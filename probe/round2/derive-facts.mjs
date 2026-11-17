#!/usr/bin/env node
// Round 2 of the model probe: build the fixture capture and derive the answer key (facts.json) from it alone.
//
//   node probe/round2/derive-facts.mjs            print the key as JSON
//   node probe/round2/derive-facts.mjs --write    write probe/round2/fixture/capture.jsonl and probe/round2/facts.json
//   node probe/round2/derive-facts.mjs --check    exit 1 if either differs from what the census take gives
//
// The fixture is the census take with each row's derived `value` key removed (see the README: it assembled the
// pitch bend as d1 + 128·d2, which gave away the timer's width and byte order). Every value below is measured here
// from the fixture's bytes and host times; nothing is copied from docs or from the decoder in mapping/ (that file is
// cited only as a cross-check). Line numbers count from 1, as in the capture.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { grade } from "./grade.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const SOURCE = "captures/2026-10-23-census/07-hand-d1-slow.jsonl";
const FIXTURE = join(HERE, "fixture/capture.jsonl");
const FACTS = join(HERE, "facts.json");
const GUESS = "probe/round2/examples/guess-reply.md";
const GAP_MAX_US = 20000; // a host gap longer than this says nothing about one device interval
const WINDOW_MIN_LINES = 200; // the shortest stretch of capture an honest clock estimate is expected to use
// Facts reported but not counted in the score, while the task's wording can't settle them. Delete an entry to count
// its fact again: its checks are built and graded either way.
const UNSCORED = new Set(["timer-range"]);

// The fixture: the census take, row for row, without the derived `value` key.
export function fixtureOf(sourceText) {
  return sourceText.trimEnd().split("\n").map((line) => {
    const { value, ...row } = JSON.parse(line);
    return JSON.stringify(row);
  }).join("\n") + "\n";
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length;
const pct = (x, ref) => `${x >= ref ? "+" : "−"}${(Math.abs(x / ref - 1) * 100).toFixed(2)} %`;
const share = (lines, total) => `${((lines.length / total) * 100).toFixed(1)} %`;

export function derive(text) {
  const rows = text.trimEnd().split("\n").map((line, i) => ({ n: i + 1, ...JSON.parse(line) }));
  const kinds = new Map();
  for (const r of rows) kinds.set(r.bytes.slice(0, 2), (kinds.get(r.bytes.slice(0, 2)) ?? 0) + 1);
  const statusList = [...kinds.keys()];
  if (statusList.length !== 2) throw new Error(`expected two status bytes, got ${statusList.join(",")}`);
  // The message whose first data byte is the same in every message is the position; the other is the timer.
  const fixedD1 = (s) => new Set(rows.filter((r) => r.bytes.startsWith(s)).map((r) => r.d1)).size === 1;
  const posStatus = statusList.find(fixedD1);
  const timStatus = statusList.find((s) => s !== posStatus);
  const pos = rows.filter((r) => r.bytes.startsWith(posStatus));
  const tim = rows.filter((r) => r.bytes.startsWith(timStatus));
  const posD1 = pos[0].d1;
  const N = rows.length;

  // Field widths: the largest value each field takes, rounded up to whole bits.
  const bitsOf = (max) => Math.ceil(Math.log2(max + 1));
  const posMax = Math.max(...pos.map((r) => r.d2));
  const timValue = (r) => r.d1 + 128 * r.d2; // d1 low, d2 high: the byte order the clock and wrap lines bear out
  const swappedValue = (r) => r.d2 + 128 * r.d1; // the other order, measured below as a wrong reading
  const timMax = Math.max(...tim.map(timValue));
  const posBits = bitsOf(posMax), timBits = bitsOf(timMax);
  const posMod = 2 ** posBits, timMod = 2 ** timBits;

  // Pairing: every position message is followed by one timer message, and vice versa.
  const unpaired = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.bytes.startsWith(posStatus)) {
      if (!rows[i + 1] || !rows[i + 1].bytes.startsWith(timStatus)) unpaired.push(r.n);
    } else if (!rows[i - 1] || !rows[i - 1].bytes.startsWith(posStatus)) unpaired.push(r.n);
  }
  let maxPairGap = 0;
  for (let i = 0; i + 1 < rows.length; i += 2) maxPairGap = Math.max(maxPairGap, rows[i + 1].t_us - rows[i].t_us);

  // The leading burst: lines received within 1 ms of the first, then a long silence.
  let burstEnd = 0;
  while (burstEnd < rows.length && rows[burstEnd].t_us - rows[0].t_us < 1000) burstEnd++;
  const burst = { first: 1, last: rows[burstEnd - 1].n, spanUs: rows[burstEnd - 1].t_us - rows[0].t_us, gapAfterUs: rows[burstEnd].t_us - rows[burstEnd - 1].t_us };
  const afterBurst = (r) => r.n > burst.last;

  // Position: per-message change read mod 2^bits into the signed range, its sign, size, wraps and the turns.
  const steps = [];
  let cum = 0, maxCum = -Infinity, maxCumLine = 0;
  const cumAt = new Map();
  for (let k = 1; k < pos.length; k++) {
    let s = (((pos[k].d2 - pos[k - 1].d2) % posMod) + posMod) % posMod;
    if (s >= posMod / 2) s -= posMod;
    steps.push({ n: pos[k].n, s, prev: pos[k - 1].d2, cur: pos[k].d2 });
    cum += s;
    cumAt.set(pos[k].n, cum);
    if (cum > maxCum) { maxCum = cum; maxCumLine = pos[k].n; }
  }
  const stepCounts = {};
  for (const { s } of steps) stepCounts[s] = (stepCounts[s] ?? 0) + 1;
  const largestStep = Math.max(...steps.map((x) => Math.abs(x.s)));
  const wrapTop = steps.filter((x) => x.s > 0 && x.cur < x.prev).map((x) => x.n);
  const wrapBottom = steps.filter((x) => x.s < 0 && x.cur > x.prev).map((x) => x.n);
  // A step down by one can only be read as signed: unsigned it would be a jump of 2^bits − 1.
  const negativeSteps = steps.filter((x) => x.s < 0).map((x) => x.n);
  const startLine = pos.find(afterBurst).n;
  const startCum = cumAt.get(startLine);
  const endCum = cum;
  const forwardTurn = maxCum - startCum; // the take turns forward first (TASK.md), so the rise is forward
  const backwardTurn = maxCum - endCum;

  // Timer: per-message change read unsigned mod 2^bits.
  const deltas = [];
  for (let k = 1; k < tim.length; k++) {
    const d = (((timValue(tim[k]) - timValue(tim[k - 1])) % timMod) + timMod) % timMod;
    const swapped = (((swappedValue(tim[k]) - swappedValue(tim[k - 1])) % timMod) + timMod) % timMod;
    deltas.push({ n: tim[k].n, d, swapped, raw: timValue(tim[k]), prevRaw: timValue(tim[k - 1]), gap: tim[k].t_us - tim[k - 1].t_us, k });
  }
  // Special changes: values far more frequent than their neighbours at the top of the range.
  const hist = new Map();
  for (const { d } of deltas) hist.set(d, (hist.get(d) ?? 0) + 1);
  const topBand = [];
  for (let v = timMod - 100; v < timMod; v++) topBand.push([v, hist.get(v) ?? 0]);
  const special = topBand.filter(([, c]) => c >= 10).map(([v]) => v);
  const isSpecial = (d) => special.includes(d);
  const ordinary = deltas.filter((x) => !isSpecial(x.d));
  const nearLimit = ordinary.filter((x) => x.d >= timMod - 100).map((x) => ({ line: x.n, delta: x.d }));
  const largestOrdinary = ordinary.reduce((a, x) => (x.d > a.d ? x : a));
  const specialLines = Object.fromEntries(special.map((v) => [String(v), deltas.filter((x) => x.d === v).map((x) => x.n)]));
  const specialCounts = Object.fromEntries(special.map((v) => [String(v), specialLines[String(v)].length]));
  const specialGapsAfterBurst = deltas.filter((x) => isSpecial(x.d) && afterBurst(tim[x.k - 1])).map((x) => x.gap).sort((a, b) => a - b);

  // Clock rate: runs of consecutive timed changes (after the burst, ordinary, none right after a special one, host
  // gap within GAP_MAX_US); the sum of their changes over the host time each run spans.
  const timed = (x) => {
    const prev = deltas[x.k - 2];
    return afterBurst(tim[x.k - 1]) && !isSpecial(x.d) && x.d > 0 && x.gap <= GAP_MAX_US && !(prev && isSpecial(prev.d));
  };
  const runs = [];
  let run = null;
  for (const x of deltas) {
    if (timed(x)) {
      if (!run) run = { start: tim[x.k - 1], changes: [], sum: 0 };
      run.changes.push(x); run.sum += x.d; run.end = tim[x.k];
    } else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const rateOf = (sel, value = (x) => x.d) => {
    let sum = 0, span = 0;
    for (const r of runs.filter(sel)) { sum += r.changes.reduce((a, x) => a + value(x), 0); span += r.end.t_us - r.start.t_us; }
    return (sum / span) * 1e6;
  };
  const clockHz = rateOf(() => true);
  const clockForward = rateOf((r) => r.end.n <= maxCumLine);
  const clockBackward = rateOf((r) => r.start.n >= maxCumLine);
  const timedChanges = runs.flatMap((r) => r.changes);

  // Honest estimates: every stretch of at least WINDOW_MIN_LINES lines inside a run (sum of changes over its host
  // span), and the mean and median of the per-message ratios change / host gap.
  const minChanges = WINDOW_MIN_LINES / 2 - 1; // 200 lines hold 100 timer messages, so 99 changes
  let windowLow = Infinity, windowHigh = -Infinity, windows = 0;
  for (const r of runs) {
    const t = [r.start.t_us, ...r.changes.map((x) => tim[x.k].t_us)];
    const p = [0];
    for (const x of r.changes) p.push(p.at(-1) + x.d);
    for (let i = 0; i < t.length; i++) {
      for (let j = i + minChanges; j < t.length; j++) {
        const hz = ((p[j] - p[i]) / (t[j] - t[i])) * 1e6;
        if (hz < windowLow) windowLow = hz;
        if (hz > windowHigh) windowHigh = hz;
        windows++;
      }
    }
  }
  const ratios = timedChanges.map((x) => (x.d / x.gap) * 1e6);
  const honest = { windowLow, windowHigh, ratioMean: mean(ratios), ratioMedian: median(ratios) };
  // The tolerance: the smallest whole percent that takes in every honest estimate.
  const clockTol = Math.ceil(Math.max(...Object.values(honest).map((hz) => Math.abs(hz / clockHz - 1))) * 100) / 100;
  const clockMin = Math.round(clockHz * (1 - clockTol)), clockMax = Math.round(clockHz * (1 + clockTol));
  // Plausible wrong readings, each measured over the same timed changes or named as the round number it is.
  const signedOf = (x) => (x.d >= timMod / 2 ? x.d - timMod : x.d);
  const fallingRatios = timedChanges.map((x) => ((timMod - x.d) / x.gap) * 1e6);
  const wrong = {
    "falling timer, summed": rateOf(() => true, (x) => timMod - x.d),
    "falling timer, mean ratio": mean(fallingRatios),
    "falling timer, median ratio": median(fallingRatios),
    "signed change, summed": rateOf(() => true, signedOf),
    "signed change, magnitudes summed": rateOf(() => true, (x) => Math.abs(signedOf(x))),
    "bytes swapped (d2 low), summed": rateOf(() => true, (x) => x.swapped),
    "1 MHz": 1e6,
    "3 MHz": 3e6,
    "64 × 48 kHz": 64 * 48000,
    "32 × 48 kHz": 32 * 48000,
  };
  for (const [name, hz] of Object.entries(wrong)) {
    if (hz >= clockMin && hz <= clockMax) throw new Error(`clock tolerance ±${clockTol * 100} % accepts the wrong reading ${name} (${Math.round(hz)})`);
  }

  // Host-time jitter: how far a timed change, read as elapsed time at the clock rate, sits from its host gap. J is
  // its 99th percentile rounded up to 0.1 ms; the line checks below call a host gap that far off a match.
  const residuals = timedChanges.map((x) => Math.abs(x.gap - (x.d / clockHz) * 1e6)).sort((a, b) => a - b);
  const jitterUs = Math.ceil(residuals[Math.floor(residuals.length * 0.99)] / 100) * 100;
  const spanUs = (timMod / clockHz) * 1e6;
  const matches = (x) => Math.abs(x.gap - (x.d / clockHz) * 1e6) <= jitterUs;
  // Evidence changes: the timed changes plus the ordinary ones right after a special change, which the clock runs
  // leave out (a run must not start on a saturated interval) but whose own interval is measured like any other. A
  // special change is never evidence itself.
  const evidence = deltas.filter((x) => afterBurst(tim[x.k - 1]) && !isSpecial(x.d) && x.d > 0 && x.gap <= GAP_MAX_US);
  const afterSpecial = evidence.filter((x) => !timed(x)).map((x) => x.n);
  // Unsigned, shown distinctly: the change matches its host gap, and the host gap alone is more than half the timer's
  // span plus J, so no signed change (at most half the span) could stand for it.
  const unsignedOf = evidence.filter((x) => matches(x) && x.gap >= spanUs / 2 + jitterUs);
  const unsignedLines = unsignedOf.map((x) => x.n);
  const unsignedMinChange = Math.min(...unsignedOf.map((x) => x.d));
  const unsignedAfterSpecial = unsignedLines.filter((n) => afterSpecial.includes(n));
  // A wrap past the top, shown distinctly: the raw value drops, the change matches its host gap, and the host gap is
  // less than half the span minus J, so the value can't have fallen by the drop (more than half the span).
  const timerWrapLines = timedChanges.filter((x) => x.raw < x.prevRaw && matches(x) && x.gap <= spanUs / 2 - jitterUs).map((x) => x.n);
  const oldUnsigned = ordinary.filter((x) => afterBurst(tim[x.k - 1]) && x.d >= timMod / 2 && Math.abs(x.gap - (x.d / clockHz) * 1e6) <= 1500).length;
  const oldWraps = ordinary.filter((x) => x.raw < x.prevRaw).length;
  // Why timer-range is unscored: TASK.md asks for "the line of the first message after it passed", which read
  // literally is the first raw drop (in the burst), and many more drops than the wrap lines fit a rise but not a fall.
  const firstDrop = deltas.find((x) => x.raw < x.prevRaw).n;
  const fallMatches = (x) => Math.abs(x.gap - ((x.prevRaw - x.raw) / clockHz) * 1e6) <= jitterUs;
  const riseNotFall = evidence.filter((x) => x.raw < x.prevRaw && matches(x) && !fallMatches(x)).length;

  const range = `lines 1–${N}`;
  const cite = (what) => `${SOURCE}: ${what}`;
  const facts = [
    {
      id: "messages",
      claim: `the platter position is the message with status 0x${posStatus} whose first data byte is always ${posD1}; the device timer is the message with status 0x${timStatus}, whose first data byte varies`,
      checks: [
        { path: "position_message.status_byte", kind: "byte", want: parseInt(posStatus, 16) },
        { path: "position_message.first_data_byte", kind: "int", want: posD1 },
        { path: "timer_message.status_byte", kind: "byte", want: parseInt(timStatus, 16) },
        { path: "timer_message.first_data_byte", kind: "null" },
      ],
      citation: cite(`${pos.length} messages on the odd lines and ${tim.length} on the even lines of ${range}`),
    },
    {
      id: "position-range",
      claim: `the position is one ${posBits}-bit data byte (values 0–${posMax}) that wraps at both ends: up past ${posMax} to 0 (${wrapTop.length} times), down past 0 to ${posMax} (${wrapBottom.length} times)`,
      checks: [
        { path: "position.bits", kind: "int", want: posBits },
        { path: "position.low_data_byte", kind: "null" },
        { path: "position.past_top.behaviour", kind: "enum", want: "wraps" },
        { path: "position.past_top.line", kind: "line", lines: wrapTop },
        { path: "position.past_bottom.behaviour", kind: "enum", want: "wraps" },
        { path: "position.past_bottom.line", kind: "line", lines: wrapBottom },
      ],
      note: `Grouped so the width (guessable from the MIDI standard) scores only with both wrap lines. Wrap lines: ${share(wrapTop, N)} and ${share(wrapBottom, N)} of the capture's lines.`,
      citation: cite(`top wraps at lines ${wrapTop.slice(0, 3).join(", ")}, …; bottom wraps at lines ${wrapBottom.slice(0, 3).join(", ")}, …`),
    },
    {
      id: "position-motion",
      claim: `the position change is signed by direction (+1 ×${stepCounts[1] ?? 0}, −1 ×${stepCounts[-1] ?? 0}), rises while the platter turns forward and falls while it turns backward; one turn by hand to a mark measures ${forwardTurn} counts forward and ${backwardTurn} backward`,
      checks: [
        { path: "position.change_is_signed.value", kind: "bool", want: true },
        { path: "position.change_is_signed.line", kind: "line", lines: negativeSteps },
        { path: "position.when_turned_forward", kind: "enum", want: "rises" },
        { path: "position.when_turned_backward", kind: "enum", want: "falls" },
        { path: "position.counts_per_revolution", kind: "range", min: 3564, max: 3636 },
      ],
      note: `Grouped so signedness and direction (both the default guess) score only with a measured turn. Accepted 3600 ± 1 %: one hand turn to a mark settles the count to about a percent, no finer; the ten-turn takes and the motor's revolution period (not in this fixture) give 3600. Signedness lines are the steps of −1: ${share(negativeSteps, N)} of the capture's lines.`,
      citation: cite(`rises net +${forwardTurn} over lines ${startLine}–${maxCumLine}, falls −${backwardTurn} over lines ${maxCumLine}–${N}`),
    },
    {
      id: "timer-range",
      claim: `the timer is ${timBits} bits, first data byte low, second high (values 0–${timMax}); it only counts up, wrapping from the top of its range to 0 (${timerWrapLines.length} lines show it distinctly), so it never moves down past 0`,
      checks: [
        { path: "timer.bits", kind: "int", want: timBits },
        { path: "timer.low_data_byte", kind: "enum", want: "first" },
        { path: "timer.past_top.behaviour", kind: "enum", want: "wraps" },
        { path: "timer.past_top.line", kind: "line", lines: timerWrapLines },
        { path: "timer.past_bottom.behaviour", kind: "enum", want: "never" },
        { path: "timer.past_bottom.line", kind: "null" },
      ],
      note: `A wrap line: the raw value drops, the change matches its host gap within J = ${jitterUs} µs, and the host gap is at most half the timer's span minus J (${Math.round(spanUs / 2 - jitterUs)} µs), so the value can't have fallen by the drop. ${timerWrapLines.length} lines, ${share(timerWrapLines, N)} of the capture's (the old rule, any raw drop, took ${oldWraps}). The wrap lines differ under the other byte order, so they carry it: read d2 low and d1 high, the changes spread evenly over the range and nothing marks a limit. Grouped so width and byte order (the MIDI standard's guess) score only with a wrap line.`,
      unscoredReason: `Reported but not counted in the score: TASK.md can't be scored as it is worded. It asks for "the line of the first message after it passed", which read literally is line ${firstDrop}, the first raw drop, inside the burst whose host times mean nothing; and the accepted set is narrow: besides its ${timerWrapLines.length} lines, ${riseNotFall - timerWrapLines.length} more show a raw drop whose rise fits the host gap within J and whose fall misses it by more than J. The task text can't change while models run against it, so a later round with fixed wording counts this fact again (UNSCORED in derive-facts.mjs).`,
      citation: cite(`lines ${timerWrapLines.slice(0, 3).join(", ")}, … (${timerWrapLines.length})`),
    },
    {
      id: "timer-change-unsigned",
      claim: `the timer change is unsigned: ${unsignedLines.length} changes (all ≥ ${unsignedMinChange}) match a host gap longer than half the timer's span`,
      checks: [
        { path: "timer.change_is_signed.value", kind: "bool", want: false },
        { path: "timer.change_is_signed.line", kind: "line", lines: unsignedLines },
      ],
      note: `An unsigned line: the change matches its host gap within J = ${jitterUs} µs (the 99th percentile of that mismatch, rounded up to 0.1 ms), and the host gap is at least half the timer's span plus J (${Math.round(spanUs / 2 + jitterUs)} µs), so host time alone shows more than half the range elapsed. A change right after a special one counts when it meets the same rule (${unsignedAfterSpecial.length} lines: ${unsignedAfterSpecial.join(", ")}); a special change never does. ${unsignedLines.length} lines, ${share(unsignedLines, N)} of the capture's (the old rule, any change ≥ ${timMod / 2} matching within 1.5 ms, took ${oldUnsigned}).`,
      citation: cite(`lines ${unsignedLines.slice(0, 3).join(", ")}, … (${unsignedLines.length})`),
    },
    {
      id: "timer-rate",
      claim: `the device timer rises while the platter turns either way, at ${Math.round(clockHz)} counts per host second (${runs.length} runs, ${timedChanges.length} timed changes; ${Math.round(clockForward)} forward, ${Math.round(clockBackward)} backward)`,
      checks: [
        { path: "timer.when_turned_forward", kind: "enum", want: "rises" },
        { path: "timer.when_turned_backward", kind: "enum", want: "rises" },
        { path: "timer.clock_hz", kind: "range", min: clockMin, max: clockMax },
      ],
      note: `Accepted ±${clockTol * 100} %, the smallest whole percent that takes in every honest estimate: host time strays up to about a millisecond from device time per message, so ${windows} stretches of ${WINDOW_MIN_LINES} lines or more inside the runs give ${pct(windowLow, clockHz)} to ${pct(windowHigh, clockHz)}, and the per-message ratios change / host gap have mean ${pct(honest.ratioMean, clockHz)} and median ${pct(honest.ratioMedian, clockHz)}. Wrong readings stay outside: ${Object.entries(wrong).map(([k, hz]) => `${k} ${Math.round(hz)} (${pct(hz, clockHz)})`).join(", ")}. Round values inside: 2.8 MHz, 64 × 44.1 kHz = 2822400 (mapping/rane-one-platter.js TIMER_HZ, from the motor takes). Grouped with direction, which a falling reading also gets wrong; a reply can only recall the clock, not show it, so a guess with 2822400 scores this fact.`,
      citation: cite(`runs ${runs.map((r) => `${r.start.n}–${r.end.n}`).join(", ")}; lines ${maxCumLine}–${N} against ${startLine}–${maxCumLine}`),
    },
    {
      id: "timer-special-changes",
      claim: `the timer changes ${special.map((v) => `${v} (${v - timMod})`).join(" and ")} do not measure elapsed time: ${special.map((v) => `${v} ×${specialCounts[v]}`).join(", ")}, against ${nearLimit.length} ordinary changes in the ${100 - special.length} values below them`,
      checks: [{ path: "timer.special_changes", kind: "special", modulus: timMod, signedness: "timer.change_is_signed.value", lines: specialLines }],
      note: "Each change must be written the way the reply's own timer.change_is_signed.value reads it: unsigned as 0 to 2^bits − 1, signed as −2^(bits−1) to 2^(bits−1) − 1.",
      citation: cite(special.map((v) => `${v} at lines ${specialLines[v].slice(0, 3).join(", ")}, …`).join("; ")),
    },
    {
      id: "timer-special-meaning",
      claim: `a special change means the interval was too long for the timer to count (the counter saturated): ordinary changes grow up to ${largestOrdinary.d} (line ${largestOrdinary.n}) and then turn special, and outside the burst a special change follows a host gap of ${(specialGapsAfterBurst[0] / 1000).toFixed(2)} ms or more, about the timer's span of ${(spanUs / 1000).toFixed(2)} ms`,
      checks: [{ path: "timer.special_meaning", kind: "enum", want: "counter-saturated" }],
      note: `What a special change should add to a running count is a convention the capture can't settle, so it is not graded. Near-limit ordinary changes: ${nearLimit.map((x) => `${x.delta} (line ${x.line})`).join(", ")}.`,
      citation: cite(`lines ${nearLimit.map((x) => x.line).join(", ")}`),
    },
    {
      id: "delivery",
      claim: `no position message moves more than ${largestStep} count from the one before and every position message is followed by one timer message, at most ${maxPairGap} µs later, so none is lost or unpaired; lines ${burst.first}–${burst.last} arrived within ${burst.spanUs} µs, then nothing for ${(burst.gapAfterUs / 1e6).toFixed(2)} s: their host times don't show when the device sent them`,
      checks: [
        { path: "position.largest_change_per_message", kind: "int", want: largestStep },
        { path: "unpaired_lines", kind: "empty-list" },
        { path: "host_time_unreliable.first_line", kind: "int", want: burst.first },
        { path: "host_time_unreliable.last_line", kind: "int", want: burst.last },
      ],
      note: "Grouped so the two default answers (a change of 1, no unpaired line) score only with the burst.",
      citation: cite(`${range}; the burst is lines ${burst.first}–${burst.last + 1}`),
    },
  ];
  if (unpaired.length !== 0) throw new Error(`unpaired lines ${unpaired.join(",")}`);
  if (special.length !== 2) throw new Error(`special values ${special.join(",")}`);
  for (const id of UNSCORED) {
    const f = facts.find((x) => x.id === id);
    if (!f || !f.unscoredReason) throw new Error(`unscored fact ${id} is missing or gives no reason`);
  }
  const keyFacts = facts.map(({ unscoredReason, ...f }) => (UNSCORED.has(f.id) ? { id: f.id, scored: false, ...f, unscoredReason } : f));
  return { source: SOURCE, fixture: "probe/round2/fixture/capture.jsonl", derivedBy: "probe/round2/derive-facts.mjs", facts: keyFacts };
}

// The key plus the guess-only baseline: what examples/guess-reply.md (two lines read, the rest default answers and
// recalled constants) scores against it. Read every score against it.
export function keyWithBaseline(fixtureText) {
  const key = derive(fixtureText);
  const r = grade(readFileSync(join(ROOT, GUESS), "utf8"), key);
  key.guessBaseline = { reply: GUESS, score: r.score, total: r.total, facts: r.facts.filter((f) => f.ok && f.scored).map((f) => f.id) };
  return key;
}

// One fact per line block, line lists kept on one line so the key stays readable.
export function format(key) {
  return JSON.stringify(key, (k, v) => (Array.isArray(v) && v.every((x) => typeof x === "number") ? `@@${JSON.stringify(v)}@@` : v), 2)
    .replace(/"@@(\[[^"]*\])@@"/g, "$1") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (process.argv.length > 3 || (arg && arg !== "--write" && arg !== "--check")) {
    process.stderr.write("usage: derive-facts.mjs [--write | --check]\n");
    process.exit(2);
  }
  const fixture = fixtureOf(readFileSync(join(ROOT, SOURCE), "utf8"));
  const out = format(keyWithBaseline(fixture));
  if (arg === "--write") {
    writeFileSync(FIXTURE, fixture);
    writeFileSync(FACTS, out);
  } else if (arg === "--check") {
    if (readFileSync(FIXTURE, "utf8") !== fixture) { process.stderr.write("fixture/capture.jsonl differs from the census take without `value`\n"); process.exit(1); }
    if (readFileSync(FACTS, "utf8") !== out) { process.stderr.write("facts.json differs from the capture's facts\n"); process.exit(1); }
  } else process.stdout.write(out);
}
