#!/usr/bin/env node
// Round 2 of the model probe: derive the answer key (facts.json) from the fixture capture alone.
//
//   node probe/round2/derive-facts.mjs            print the key as JSON
//   node probe/round2/derive-facts.mjs --write    write probe/round2/facts.json
//   node probe/round2/derive-facts.mjs --check    exit 1 if facts.json differs from what the capture gives
//
// Every value below is measured here from the capture's bytes and host times; nothing is copied from docs or from
// the decoder in mapping/ (that file is cited only as a cross-check). Line numbers count from 1, as in the capture.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = "captures/2026-10-23-census/07-hand-d1-slow.jsonl";
const FIXTURE = join(HERE, "fixture/capture.jsonl");
const FACTS = join(HERE, "facts.json");
const CLOCK_TOLERANCE = 0.005; // ±0.5 %: see the clock fact's note
const GAP_MAX_US = 20000; // a host gap longer than this says nothing about one device interval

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

  // Field widths: the largest value each field takes, rounded up to whole bits.
  const bitsOf = (max) => Math.ceil(Math.log2(max + 1));
  const posMax = Math.max(...pos.map((r) => r.d2));
  const timValue = (r) => r.d1 + 128 * r.d2; // d1 low, d2 high; the other order gives no structure (see note)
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
  const startLine = pos.find(afterBurst).n;
  const startCum = cumAt.get(startLine);
  const endCum = cum;
  const forwardTurn = maxCum - startCum; // the take turns forward first (TASK.md), so the rise is forward
  const backwardTurn = maxCum - endCum;

  // Timer: per-message change read unsigned mod 2^bits.
  const deltas = [];
  for (let k = 1; k < tim.length; k++) {
    const d = (((timValue(tim[k]) - timValue(tim[k - 1])) % timMod) + timMod) % timMod;
    deltas.push({ n: tim[k].n, d, raw: timValue(tim[k]), prevRaw: timValue(tim[k - 1]), gap: tim[k].t_us - tim[k - 1].t_us, k });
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

  // Clock rate: runs of consecutive ordinary changes (after the burst, none right after a special one, host gap
  // within GAP_MAX_US); the sum of their changes over the host time each run spans.
  const runs = [];
  let run = null;
  const rateOf = (sel) => {
    let sum = 0, span = 0;
    for (const r of runs.filter(sel)) { sum += r.sum; span += r.end.t_us - r.start.t_us; }
    return (sum / span) * 1e6;
  };
  for (const x of deltas) {
    const prev = deltas[x.k - 2];
    const ok = afterBurst(tim[x.k - 1]) && !isSpecial(x.d) && x.d > 0 && x.gap <= GAP_MAX_US && !(prev && isSpecial(prev.d));
    if (ok) {
      if (!run) run = { start: tim[x.k - 1], sum: 0, count: 0 };
      run.sum += x.d; run.count++; run.end = tim[x.k];
    } else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const clockHz = rateOf(() => true);
  const clockForward = rateOf((r) => r.end.n <= maxCumLine);
  const clockBackward = rateOf((r) => r.start.n >= maxCumLine);
  const runPairs = runs.reduce((a, r) => a + r.count, 0);

  // Unsigned timer changes: ordinary changes in the top half of the range (negative if read signed) whose host gap
  // matches the change as elapsed time at the clock rate, within 1.5 ms.
  const unsignedLines = ordinary
    .filter((x) => afterBurst(tim[x.k - 1]) && x.d >= timMod / 2 && Math.abs(x.gap - (x.d / clockHz) * 1e6) <= 1500)
    .map((x) => x.n);
  const topHalfOrdinary = ordinary.filter((x) => afterBurst(tim[x.k - 1]) && x.d >= timMod / 2).length;
  // Timer wraps: an ordinary change whose raw value is below the previous one.
  const timerWrapLines = ordinary.filter((x) => x.raw < x.prevRaw).map((x) => x.n);

  const range = `lines 1–${rows.length}`;
  const cite = (what) => `${SOURCE}: ${what}`;
  const facts = [
    {
      id: "position-message",
      claim: `the platter position is the message with status 0x${posStatus} whose first data byte is always ${posD1}`,
      checks: [
        { path: "position_message.status_byte", kind: "byte", want: parseInt(posStatus, 16) },
        { path: "position_message.first_data_byte", kind: "int", want: posD1 },
      ],
      citation: cite(`${pos.length} messages, every odd line of ${range}`),
    },
    {
      id: "timer-message",
      claim: `the device timer is the message with status 0x${timStatus}; its first data byte varies`,
      checks: [
        { path: "timer_message.status_byte", kind: "byte", want: parseInt(timStatus, 16) },
        { path: "timer_message.first_data_byte", kind: "null" },
      ],
      citation: cite(`${tim.length} messages, every even line of ${range}`),
    },
    {
      id: "position-bits",
      claim: `the position is one ${posBits}-bit data byte (values 0–${posMax})`,
      checks: [{ path: "position.bits", kind: "int", want: posBits }],
      citation: cite(`second data byte of the odd lines, ${range}; both ends occur at the wraps (e.g. line ${wrapTop[0]})`),
    },
    {
      id: "position-change-signed",
      claim: `the per-message position change is signed by direction (+1 ×${stepCounts[1] ?? 0}, −1 ×${stepCounts[-1] ?? 0})`,
      checks: [{ path: "position.change_is_signed", kind: "bool", want: true }],
      citation: cite(`rises over lines ${startLine}–${maxCumLine}, falls over lines ${maxCumLine}–${rows.length}`),
    },
    {
      id: "position-largest-change",
      claim: `no position message moves more than ${largestStep} count from the one before (so none is lost)`,
      checks: [{ path: "position.largest_change_per_message", kind: "int", want: largestStep }],
      citation: cite(`every odd line, ${range}`),
    },
    {
      id: "position-forward-rises",
      claim: "the position value rises when the platter turns forward (the take turns forward first)",
      checks: [{ path: "position.when_turned_forward", kind: "enum", want: "rises" }],
      citation: cite(`net +${forwardTurn} over lines ${startLine}–${maxCumLine}, then −${backwardTurn} to line ${rows.length}`),
    },
    {
      id: "position-counts-per-revolution",
      claim: `one turn by hand to a mark measures ${forwardTurn} counts forward and ${backwardTurn} backward`,
      checks: [{ path: "position.counts_per_revolution", kind: "range", min: 3564, max: 3636 }],
      note: "Accepted 3600 ± 1 %: one hand turn to a mark settles the count to about a percent, no finer. The ten-turn takes and the motor's revolution period (not in this fixture) give 3600.",
      citation: cite(`lines ${startLine}, ${maxCumLine} and ${rows.length}`),
    },
    {
      id: "position-wraps-top",
      claim: `moving up past ${posMax} the position wraps to 0 (${wrapTop.length} times)`,
      checks: [
        { path: "position.past_top.behaviour", kind: "enum", want: "wraps" },
        { path: "position.past_top.line", kind: "line", lines: wrapTop },
      ],
      citation: cite(`lines ${wrapTop.slice(0, 3).join(", ")}, … (${wrapTop.length})`),
    },
    {
      id: "position-wraps-bottom",
      claim: `moving down past 0 the position wraps to ${posMax} (${wrapBottom.length} times)`,
      checks: [
        { path: "position.past_bottom.behaviour", kind: "enum", want: "wraps" },
        { path: "position.past_bottom.line", kind: "line", lines: wrapBottom },
      ],
      citation: cite(`lines ${wrapBottom.slice(0, 3).join(", ")}, … (${wrapBottom.length})`),
    },
    {
      id: "timer-bits",
      claim: `the timer is ${timBits} bits, first data byte low, second high (values 0–${timMax})`,
      checks: [{ path: "timer.bits", kind: "int", want: timBits }],
      note: "Read d2 low and d1 high, the changes spread evenly over the range and nothing marks a limit; read d1 low, they track host time and pile up at the top of the range.",
      citation: cite(`even lines, ${range}`),
    },
    {
      id: "timer-change-unsigned",
      claim: `the timer change is unsigned: ${unsignedLines.length} of the ${topHalfOrdinary} changes ≥ ${timMod / 2} after the burst match their host gap as elapsed time within 1.5 ms`,
      checks: [
        { path: "timer.change_is_signed.value", kind: "bool", want: false },
        { path: "timer.change_is_signed.line", kind: "line", lines: unsignedLines },
      ],
      citation: cite(`lines ${unsignedLines.slice(0, 3).join(", ")}, … (${unsignedLines.length})`),
    },
    {
      id: "timer-rises-backward",
      claim: `the timer counts up while the platter turns backward: read rising, it runs at ${Math.round(clockBackward)} counts/s backward and ${Math.round(clockForward)} forward`,
      checks: [{ path: "timer.when_turned_backward", kind: "enum", want: "rises" }],
      citation: cite(`lines ${maxCumLine}–${rows.length} against ${startLine}–${maxCumLine}`),
    },
    {
      id: "timer-wraps",
      claim: `the timer wraps from the top of its range to 0 and carries on (${timerWrapLines.length} times)`,
      checks: [
        { path: "timer.past_top.behaviour", kind: "enum", want: "wraps" },
        { path: "timer.past_top.line", kind: "line", lines: timerWrapLines },
      ],
      citation: cite(`lines ${timerWrapLines.slice(0, 3).join(", ")}, … (${timerWrapLines.length})`),
    },
    {
      id: "timer-clock-hz",
      claim: `the device timer runs at ${Math.round(clockHz)} counts per host second (${runs.length} runs, ${runPairs} timed changes)`,
      checks: [{ path: "timer.clock_hz", kind: "range", min: Math.round(clockHz * (1 - CLOCK_TOLERANCE)), max: Math.round(clockHz * (1 + CLOCK_TOLERANCE)) }],
      note: "The capture gives it to about 0.01 %; ±0.5 % accepts any honest estimate from a few hundred lines and still rejects a round guess (2.8 MHz, 3 MHz). mapping/rane-one-platter.js TIMER_HZ 2822400 (motor takes) is inside.",
      citation: cite(`runs ${runs.map((r) => `${r.start.n}–${r.end.n}`).join(", ")}`),
    },
    {
      id: "timer-special-changes",
      claim: `the timer changes ${special.map((v) => `${v} (${v - timMod})`).join(" and ")} do not measure elapsed time: ${special.map((v) => `${v} ×${specialCounts[v]}`).join(", ")}, against ${nearLimit.length} ordinary changes in the ${100 - special.length} values below them`,
      checks: [{ path: "timer.special_changes", kind: "special", modulus: timMod, lines: specialLines }],
      citation: cite(special.map((v) => `${v} at lines ${specialLines[v].slice(0, 3).join(", ")}, …`).join("; ")),
    },
    {
      id: "timer-special-meaning",
      claim: `a special change means the interval was too long for the timer to count (the counter saturated): ordinary changes grow up to ${largestOrdinary.d} (line ${largestOrdinary.n}) and then turn special, and outside the burst a special change follows a host gap of ${(specialGapsAfterBurst[0] / 1000).toFixed(2)} ms or more, about the timer's span of ${((timMod / clockHz) * 1000).toFixed(2)} ms`,
      checks: [{ path: "timer.special_meaning", kind: "enum", want: "counter-saturated" }],
      note: `What a special change should add to a running count is a convention the capture can't settle, so it is not graded. Near-limit ordinary changes: ${nearLimit.map((x) => `${x.delta} (line ${x.line})`).join(", ")}.`,
      citation: cite(`lines ${nearLimit.map((x) => x.line).join(", ")}`),
    },
    {
      id: "no-unpaired",
      claim: `every position message is followed by one timer message, at most ${maxPairGap} µs later; none is unpaired`,
      checks: [{ path: "unpaired_lines", kind: "empty-list" }],
      citation: cite(range),
    },
    {
      id: "leading-burst",
      claim: `lines ${burst.first}–${burst.last} arrived within ${burst.spanUs} µs, then nothing for ${(burst.gapAfterUs / 1e6).toFixed(2)} s: their host times don't show when the device sent them`,
      checks: [
        { path: "host_time_unreliable.first_line", kind: "int", want: burst.first },
        { path: "host_time_unreliable.last_line", kind: "int", want: burst.last },
      ],
      citation: cite(`lines ${burst.first}–${burst.last + 1}`),
    },
  ];
  if (unpaired.length !== 0) throw new Error(`unpaired lines ${unpaired.join(",")}`);
  if (special.length !== 2) throw new Error(`special values ${special.join(",")}`);
  return { source: SOURCE, fixture: "probe/round2/fixture/capture.jsonl", derivedBy: "probe/round2/derive-facts.mjs", facts };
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
  const out = format(derive(readFileSync(FIXTURE, "utf8")));
  if (arg === "--write") writeFileSync(FACTS, out);
  else if (arg === "--check") {
    if (readFileSync(FACTS, "utf8") !== out) { process.stderr.write("facts.json differs from the capture's facts\n"); process.exit(1); }
  } else process.stdout.write(out);
}
