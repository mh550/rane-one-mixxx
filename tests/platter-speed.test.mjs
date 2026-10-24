// The platter speed estimator (M4-05): the platter's speed ratio from the device timestamps through a filter, with a
// host-time fallback for samples the device didn't time (below the timer's 0.086 limit, D23). Spec:
// docs/plans/2026-10-19-M4-platter-core.md, Speed estimator and Filter choice (D22). Labelled data:
// tools/synth-platter (tests/fixtures/motion); real data: captures/2026-10-19-quick/platter.jsonl.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readJsonl } from "../tools/lib/jsonl.mjs";
import { loadPlatter, plain, QUICK_CAPTURE } from "./helpers/load-platter.mjs";
import { synthDir, readMotion } from "./helpers/synth.mjs";
import { parseScript, createMotion } from "../tools/lib/synth-platter.mjs";
import { runEstimator } from "./helpers/run-core.mjs";
import { benchInputs, measure, pick } from "./helpers/filter-bench.mjs";
import { platterWindows } from "../tools/lib/platter-windows.mjs";

const P = loadPlatter();
const CAPTURE = QUICK_CAPTURE;
const S = (us) => us / 1e6;

let synth;
const files = {};
before(() => {
  synth = synthDir("platter-speed-");
  for (const name of ["constant33", "constant45", "step", "slow", "backspin", "drop-and-burst", "scratch"]) {
    files[name] = readJsonl(synth.generate(name));
  }
  const twin = readMotion("drop-and-burst");
  twin.segments = twin.segments.map((s) => (s.kind === "drop" ? { ...s, percent: 0 } : s));
  files["drop-and-burst-twin"] = readJsonl(synth.generate(twin));
});
after(() => synth.cleanup());

// The worst |ratio - want| over results with fromUs <= t < toUs.
function worst(out, want, fromUs, toUs = Infinity) {
  let w = 0, at = null;
  for (const r of out) {
    if (r.t < fromUs || r.t >= toUs) continue;
    const e = Math.abs(r.ratio - want);
    if (e > w) [w, at] = [e, r.t];
  }
  return { w, at };
}

// Both candidate filters must meet the acceptance (plan: Speed estimator, Acceptance); the default is D22's pick.
const FILTERS = [
  ["default", undefined],
  ["alpha-beta", { FILTER: "alpha-beta" }],
  ["one-euro", { FILTER: "one-euro" }],
];

for (const [label, config] of FILTERS) {
  test(`${label}: constant33 reads 1.000 ± 0.002 on every push after the first 50 ms`, () => {
    const { out } = runEstimator(P, files.constant33, config);
    const { w, at } = worst(out, 1, 50000);
    assert.ok(w <= 0.002, `|ratio - 1| = ${w.toFixed(5)} at ${S(at)} s`);
    assert.ok(out.filter((r) => r.t >= 50000).every((r) => r.timed), "every push after 50 ms is timed");
  });

  test(`${label}: constant45 with rpm RPM_45 reads 1.000 ± 0.002 after the first 50 ms`, () => {
    const { out } = runEstimator(P, files.constant45, { ...config, rpm: P.DEFAULTS.RPM_45 });
    const { w, at } = worst(out, 1, 50000);
    assert.ok(w <= 0.002, `|ratio - 1| = ${w.toFixed(5)} at ${S(at)} s`);
  });

  test(`${label}: a step from 1.0 to 0.5 is within 0.5 ± 0.02 within 100 ms`, () => {
    const { out } = runEstimator(P, files.step, config);
    const before = worst(out, 1, 50000, 2000000);
    assert.ok(before.w <= 0.002, `before the step |ratio - 1| = ${before.w.toFixed(5)} at ${S(before.at)} s`);
    const afterStep = worst(out, 0.5, 2100000);
    assert.ok(afterStep.w <= 0.02, `from 2.1 s |ratio - 0.5| = ${afterStep.w.toFixed(5)} at ${S(afterStep.at)} s`);
  });

  test(`${label}: slow (0.02) is untimed and the host-time ratio is within ± 20 %`, () => {
    const { out } = runEstimator(P, files.slow, config);
    const late = out.filter((r) => r.t >= 250000);
    assert.ok(late.length > 100);
    assert.ok(late.every((r) => r.timed === false), "timed is false on every push");
    const { w, at } = worst(out, 0.02, 250000);
    assert.ok(w <= 0.004, `|ratio - 0.02| = ${w.toFixed(5)} at ${S(at)} s`);
  });

  test(`${label}: the backspin goes negative`, () => {
    const { out } = runEstimator(P, files.backspin, config);
    const spin = out.filter((r) => r.t >= 1050000 && r.t < 1800000 && !r.heartbeat);
    assert.ok(spin.length > 100);
    assert.ok(spin.every((r) => r.ratio < 0), "every sample in 1.05-1.8 s is negative");
    assert.ok(Math.min(...spin.map((r) => r.ratio)) < -2.5, "it reaches the script's -3");
  });

  test(`${label}: dropped messages and the 40 ms stall change the ratio by less than 0.01`, () => {
    const dropped = runEstimator(P, files["drop-and-burst"], config);
    const twin = runEstimator(P, files["drop-and-burst-twin"], config);
    assert.ok(dropped.decoderStats.samples < twin.decoderStats.samples - 300, "the drop removed ~400 samples");
    assert.equal(dropped.decoderStats.untrustedTimers, 1, "the burst's first sample is untimed (plan, synth-platter)");
    let maxDiff = 0, at = null, j = 0;
    for (const r of dropped.out) {
      while (j + 1 < twin.out.length && twin.out[j + 1].t <= r.t) j++;
      if (r.t < 50000) continue;
      const d = Math.abs(r.ratio - twin.out[j].ratio);
      if (d > maxDiff) [maxDiff, at] = [d, r.t];
    }
    assert.ok(maxDiff < 0.01, `max |Δratio| vs the undropped twin = ${maxDiff.toFixed(5)} at ${S(at)} s`);
    const { w, at: wAt } = worst(dropped.out, 1, 50000);
    assert.ok(w < 0.01, `|ratio - 1| = ${w.toFixed(5)} at ${S(wAt)} s`);
    const low = dropped.out.filter((r) => r.t >= 50000 && r.ratio < 1 - P.DEFAULTS.TAKEOVER_TOL);
    assert.deepEqual(low, [], "no ratio below 1 - TAKEOVER_TOL through the stall");
  });
}

test("the real quick capture reads 1.00 ± 0.01 through the motor phase 20-36 s", () => {
  const { out } = runEstimator(P, readJsonl(CAPTURE));
  const { w, at } = worst(out, 1, 20000000, 36000000);
  assert.ok(w <= 0.01, `|ratio - 1| = ${w.toFixed(5)} at ${S(at)} s`);
});

// Hand-built samples: cumulative ticks and timer as the decoder emits them. At ratio 1 and 33⅓ one tick is 1411.2
// timer counts and 0.5 ms.
const TPT = 1411.2;
const at1 = (ticks, hostTimeUs) => ({ ticks, timer: Math.round(ticks * TPT), hostTimeUs });

test("createSpeedEstimator returns push and stats, and the first sample reads 0 untimed", () => {
  const est = P.createSpeedEstimator();
  assert.deepEqual(plain(est.push(at1(0, 0))), { ratio: 0, timed: false });
  assert.deepEqual(Object.keys(plain(est.stats())).sort(),
    ["clampedTimes", "heldOverStall", "malformed", "pushed", "repeats", "reseeds", "ringSize", "timed", "untimed"]);
});

test("the first valid timer delta seeds the filter with its instantaneous ratio", () => {
  const est = P.createSpeedEstimator();
  est.push(at1(0, 0));
  const r = plain(est.push({ ticks: 2, timer: 2822, hostTimeUs: 1000 }));
  assert.equal(r.timed, true);
  assert.ok(Math.abs(r.ratio - (2 * TPT) / 2822) < 1e-9, `ratio ${r.ratio}`);
  assert.equal(est.stats().reseeds, 1);
});

test("rpm RPM_45 scales the ratio: 2700 ticks/s reads 1.0", () => {
  const est = P.createSpeedEstimator({ rpm: P.DEFAULTS.RPM_45 });
  const tpt45 = P.DEFAULTS.TIMER_HZ / 2700;
  est.push({ ticks: 0, timer: 0, hostTimeUs: 0 });
  const r = est.push({ ticks: 3, timer: Math.round(3 * tpt45), hostTimeUs: 1000 });
  assert.ok(Math.abs(r.ratio - 1) < 1e-3, `ratio ${r.ratio}`);
});

test("after a null-timer sample the next timed sample takes ticks and timer from the last timed sample", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 20; i++) est.push(at1(2 * i, 1000 * i));
  const nul = plain(est.push({ ticks: 42, timer: null, hostTimeUs: 21000 }));
  assert.ok(Math.abs(nul.ratio - 1) < 0.02, `the null-timer sample reads ${nul.ratio}`);
  const r = plain(est.push(at1(44, 22000)));
  assert.equal(r.timed, true);
  assert.ok(Math.abs(r.ratio - 1) < 0.002, `ratio ${r.ratio} (0.5 if it paired 2 ticks with the 2-message span)`);
});

test("a marker (timer not rising) goes through the host-time path", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) est.push(at1(2 * i, 1000 * i));
  // The platter stops dead: marker samples 30 ms apart (over TIMER_GAP_MAX_US, as in the capture's hold), each
  // adding -1 to the timer and dithering ±1 tick. Each one alone already bounds the speed to 0.086.
  let r, timer = Math.round(600 * TPT);
  for (let k = 1; k <= 8; k++) {
    timer -= 1;
    r = plain(est.push({ ticks: 600 + (k % 2), timer, hostTimeUs: 300000 + 30000 * k }));
    assert.equal(r.timed, false, `marker ${k}`);
    assert.ok(Math.abs(r.ratio) <= TPT / P.DEFAULTS.TIMER_MARKER_MIN + 1e-12, `marker ${k}: ${r.ratio}`);
  }
  assert.ok(Math.abs(r.ratio) <= 0.01, `after 240 ms held the ratio is ${r.ratio}`);
});

// One tick per message at a given ratio, as the decoder would emit it: the timer delta is TPT / ratio.
function slowRun(est, ratio, n, start) {
  let { ticks, timer, t } = start;
  let r;
  for (let i = 0; i < n; i++) {
    ticks += 1;
    timer += Math.round(TPT / ratio);
    t += Math.round(500 / ratio);
    r = plain(est.push({ ticks, timer, hostTimeUs: t }));
  }
  return { r, state: { ticks, timer, t } };
}

test("every valid timer delta is timed, however slow; only samples without device time go to host time (D23)", () => {
  const est = P.createSpeedEstimator();
  let state = { ticks: 0, timer: 0, t: 0 };
  est.push({ ticks: 0, timer: 0, hostTimeUs: 0 });
  for (const ratio of [0.11, 0.09, 0.087, 0.13]) {
    const run = slowRun(est, ratio, 60, state);
    state = run.state;
    assert.equal(run.r.timed, true, `${ratio} has valid deltas (${Math.round(TPT / ratio)} counts per tick)`);
    assert.ok(Math.abs(run.r.ratio - ratio) < 0.002, `${ratio} reads ${run.r.ratio}`);
  }
  assert.equal(est.stats().reseeds, 1, "the filter was seeded once and never dropped");
});

test("a marker within TIMER_GAP_MAX_US bounds the speed: 0 to 0.086 per tick, in the ticks' direction (a reversal)", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) est.push(at1(2 * i, 1000 * i));
  // The record turns round: 8 ms without a tick, so the timestamp saturates. The 200 ms host window alone would
  // still read 0.9 here.
  const turn = plain(est.push({ ticks: 601, timer: Math.round(600 * TPT) - 1, hostTimeUs: 308000 }));
  assert.equal(turn.timed, false);
  const bound = TPT / P.DEFAULTS.TIMER_MARKER_MIN;
  assert.ok(turn.ratio >= 0 && turn.ratio <= bound + 1e-12, `the marker sample reads ${turn.ratio}, bound ${bound}`);
  const est2 = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) est2.push(at1(2 * i, 1000 * i));
  const against = plain(est2.push({ ticks: 599, timer: Math.round(600 * TPT) - 1, hostTimeUs: 308000 }));
  assert.equal(against.ratio, 0, "a tick back after forward motion reads 0, not the window's +0.9");
  // Then back the other way, timed again: one tick 4 ms later is -0.125, and the filter re-seeds from it.
  const back = plain(est.push({ ticks: 600, timer: Math.round(600 * TPT) - 1 + Math.round(8 * TPT), hostTimeUs: 312000 }));
  assert.equal(back.timed, true);
  assert.ok(Math.abs(back.ratio + 0.125) < 1e-3, `back: ${back.ratio}`);
  assert.equal(est.stats().reseeds, 2);
});

test("a scratch (200 ticks, 0.5 s) never reads beyond its own range; nothing below -0.5 unless it truly is below -0.4", () => {
  const { out } = runEstimator(P, files.scratch);
  const m = createMotion(parseScript(readMotion("scratch")));
  const peakTrue = Math.max(...[...Array(2000).keys()].map((i) => Math.abs(m.ratioAt(1 + i / 1000))));
  const seg = out.filter((r) => r.t >= 1000000 && r.t < 3000000);
  const worstAbs = Math.max(...seg.map((r) => Math.abs(r.ratio)));
  assert.ok(worstAbs <= peakTrue * 1.02, `peak |ratio| ${worstAbs} vs true ${peakTrue}`);
  // T1 (backspin) fires on r < -0.5 at once; allow the estimator's lag of a few ms.
  const falseBackspin = seg.filter((r) => r.ratio < -0.5 && m.ratioAt(r.t / 1e6 - 0.01) > -0.4 && m.ratioAt(r.t / 1e6) > -0.4);
  assert.deepEqual(falseBackspin.map((r) => [S(r.t), r.ratio]), []);
  // Away from the segment's edges (the script jumps from 1.0 to 1.257 at 1 s), real samples only.
  const inner = seg.filter((r) => !r.heartbeat && r.t >= 1100000 && r.t < 2900000);
  const err = Math.max(...inner.map((r) => Math.abs(r.ratio - m.ratioAt(r.t / 1e6))));
  assert.ok(err < 0.15, `peak error against the true ratio ${err.toFixed(3)}`);
});

test("a sample with no device time after a host gap over TIMER_GAP_MAX_US keeps the timed ratio (a host stall)", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) est.push(at1(2 * i, 1000 * i));
  // 40 ms of host silence, then a burst: the first sample's timer was not trusted by the decoder (-1).
  const t0 = Math.round(600 * TPT);
  const held = plain(est.push({ ticks: 602, timer: t0 - 1, hostTimeUs: 340000, untrusted: true }));
  assert.ok(Math.abs(held.ratio - 1) < 0.002 && held.timed, `the burst's first sample: ${JSON.stringify(held)}`);
  const next = plain(est.push({ ticks: 604, timer: t0 - 1 + 2822, hostTimeUs: 340000 }));
  assert.ok(Math.abs(next.ratio - 1) < 0.002 && next.timed, `the next one: ${JSON.stringify(next)}`);
  // STALL_MS after the last timed sample it is no longer held.
  const late = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) late.push(at1(2 * i, 1000 * i));
  const r = plain(late.push({ ticks: 602, timer: t0 - 1, hostTimeUs: 360000, untrusted: true }));
  assert.equal(r.timed, false);
});

// Pushes `ticks` as markers every `everyMs` (timer -1 each) with heartbeats every 20 ms between them, from `fromUs`
// for `ms`; returns the results with their times.
function creep(est, { ticks, timer, fromUs, everyMs, ms, step = 1 }) {
  const out = [];
  let nextReal = fromUs + everyMs * 1000;
  for (let t = fromUs + 20000; t <= fromUs + ms * 1000; t += 20000) {
    while (nextReal <= t) {
      ticks += step;
      timer -= 1;
      out.push({ t: nextReal, real: true, ...plain(est.push({ ticks, timer, hostTimeUs: nextReal })) });
      nextReal += everyMs * 1000;
    }
    if (t !== nextReal - everyMs * 1000) out.push({ t, ...plain(est.push({ ticks, timer: null, hostTimeUs: t })) });
  }
  return out;
}

for (const everyMs of [25, 33, 40, 60]) {
  test(`after timed motion, a creep of 1 tick per ${everyMs} ms (markers, heartbeats between) reads it within 60 ms`, () => {
    const est = P.createSpeedEstimator();
    for (let i = 0; i <= 300; i++) est.push(at1(2 * i, 1000 * i));
    const truth = 1 / (everyMs / 1000) / 2000;
    const out = creep(est, { ticks: 600, timer: Math.round(600 * TPT), fromUs: 300000, everyMs, ms: 1000 });
    const late = out.filter((r) => r.t >= 360000);
    const bad = late.filter((r) => r.timed || Math.abs(r.ratio - truth) > 0.03);
    assert.deepEqual(bad.slice(0, 3), [], `truth ${truth.toFixed(4)}`);
  });
}

test("a back-cue then a dead stop: heartbeats after STALL_MS read at most 1 tick in the silence (no false backspin)", () => {
  const est = P.createSpeedEstimator();
  let ticks = 0, timer = 0, t = 0;
  const step = (dTicks, us) => {
    ticks += dTicks;
    timer += Math.round(us * 2.8224); // device time = host time
    t += us;
    return plain(est.push({ ticks, timer, hostTimeUs: t }));
  };
  for (let i = 0; i < 300; i++) step(2, 1000); // 1.0
  for (let i = 0; i < 150; i++) step(-3, 1000); // -1.5 for 150 ms
  for (const us of [1000, 1000, 2000, 2000, 3000, 4000, 5000]) step(-1, us); // a quick decel
  const stopUs = t;
  const out = [];
  for (let k = 1; k <= 15; k++) {
    const hb = stopUs + 20000 * k;
    out.push({ t: hb, ...plain(est.push({ ticks, timer: null, hostTimeUs: hb })) });
  }
  for (const r of out.filter((r) => r.t - stopUs >= 50000)) {
    const bound = 1 / ((r.t - stopUs) / 1e6) / 2000;
    assert.ok(Math.abs(r.ratio) <= bound + 1e-12, `${(r.t - stopUs) / 1000} ms after the stop: ${r.ratio}`);
  }
  assert.deepEqual(out.at(-1), { t: out.at(-1).t, ratio: 0, timed: false });
});

test("the host-time ring stays bounded through a long timed run", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 120000; i++) {
    est.push(at1(2 * i, 1000 * i));
    if (i % 20 === 0) est.push({ ticks: 2 * i, timer: null, hostTimeUs: 1000 * i + 500 });
  }
  const size = est.stats().ringSize;
  assert.ok(size > 200 && size <= 1000, `ring ${size} after 120 s`);
});

test("lost pitch bends (every 10th) leave constant33 within 1.000 ± 0.002", () => {
  let n = 0;
  const records = files.constant33.filter((r) => r.type !== "pb" || ++n % 10 !== 5);
  const { out, decoderStats } = runEstimator(P, records);
  assert.ok(decoderStats.nullTimers > 900, `${decoderStats.nullTimers} null timers`);
  const { w, at } = worst(out, 1, 50000);
  assert.ok(w <= 0.002, `|ratio - 1| = ${w.toFixed(5)} at ${S(at)} s`);
});

test("a run of 5-19 lost pairs (a wrapped timestamp under TIMER_GAP_MAX_US) leaves constant33 within 1.00 ± 0.05", () => {
  // M4-08 review #1: before the fix the first sample after the run read 29.76 (5 lost), 5.73, 2.76, 9.23, 7.67 (19).
  for (const lost of [5, 6, 8, 12, 19]) {
    const i0 = files.constant33.findIndex((r) => r.t_us >= 1e6 && r.type === "cc");
    const records = files.constant33.filter((r, i) => i < i0 || i >= i0 + 2 * lost);
    const { out, decoderStats } = runEstimator(P, records);
    assert.ok(decoderStats.untrustedTimers >= 1, `${lost} lost: untrustedTimers ${decoderStats.untrustedTimers}`);
    const { w, at } = worst(out, 1, 50000);
    assert.ok(w <= 0.05, `${lost} lost: |ratio - 1| = ${w.toFixed(3)} at ${S(at)} s`);
  }
});

test("heartbeats hold the ratio for STALL_MS, then decay it to 0 within HOST_WINDOW_MS", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 300; i++) est.push(at1(2 * i, 1000 * i));
  const beat = (t) => plain(est.push({ ticks: 600, timer: null, hostTimeUs: t }));
  const held = beat(300000 + 40000);
  assert.ok(Math.abs(held.ratio - 1) < 0.002 && held.timed, `40 ms after the last sample: ${JSON.stringify(held)}`);
  assert.equal(est.stats().heldOverStall, 1);
  // After STALL_MS no tick in 60 ms means under 1 tick in 60 ms, whatever the 200 ms window says (0.7 here).
  const decaying = beat(300000 + 60000);
  assert.ok(decaying.ratio >= 0 && decaying.ratio <= 1 / 0.06 / 2000 + 1e-12 && !decaying.timed, `60 ms: ${decaying.ratio}`);
  const gone = beat(300000 + 200000);
  assert.deepEqual(gone, { ratio: 0, timed: false });
});

test("a repeated sample is a no-op that returns the previous result", () => {
  const est = P.createSpeedEstimator();
  est.push(at1(0, 0));
  const s = at1(2, 1000);
  const first = plain(est.push(s));
  assert.deepEqual(plain(est.push({ ...s })), first);
  assert.deepEqual(plain(est.push(s)), first);
  assert.equal(est.stats().repeats, 2);
  assert.equal(est.stats().pushed, 4);
});

test("a sample earlier than the last is clamped to the last host time, not dropped", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 20; i++) est.push(at1(2 * i, 1000 * i));
  const r = plain(est.push(at1(42, 19000)));
  assert.equal(r.timed, true);
  assert.ok(Math.abs(r.ratio - 1) < 0.002);
  assert.equal(est.stats().clampedTimes, 1);
});

test("createSpeedEstimator never throws on a null timer, junk or a throwing sample; it returns the previous result", () => {
  const est = P.createSpeedEstimator();
  for (let i = 0; i <= 20; i++) est.push(at1(2 * i, 1000 * i));
  const last = plain(est.push(at1(42, 21000)));
  const evil = {};
  Object.defineProperty(evil, "ticks", { get() { throw new Error("boom"); } });
  const junk = [undefined, null, 7, "x", [], {}, evil,
    { ticks: 1.5, timer: 0, hostTimeUs: 22000 }, { ticks: 44, timer: "x", hostTimeUs: 22000 },
    { ticks: 44, timer: NaN, hostTimeUs: 22000 }, { ticks: 44, timer: null, hostTimeUs: NaN },
    { ticks: 44, timer: null, hostTimeUs: Infinity }, { ticks: Infinity, timer: null, hostTimeUs: 22000 }];
  for (const s of junk) {
    let r;
    assert.doesNotThrow(() => { r = est.push(s); }, `push(${String(s)})`);
    assert.deepEqual(plain(r), last, `push(${JSON.stringify(s)}) returns the previous result`);
  }
  assert.equal(est.stats().malformed, junk.length);
  for (let i = 0; i < 3; i++) assert.doesNotThrow(() => est.push({ ticks: 44, timer: null, hostTimeUs: 22000 }));
  assert.equal(est.stats().repeats, 2, "a repeated null-timer sample is a repeat");
  const next = plain(est.push(at1(46, 23000)));
  assert.ok(Math.abs(next.ratio - 1) < 0.002, `still tracking after the junk: ${next.ratio}`);
});

test("a bad config falls back to the defaults key by key", () => {
  const evil = {};
  Object.defineProperty(evil, "rpm", { get() { throw new Error("boom"); } });
  for (const config of [null, 5, "x", [], evil, { FILTER: "kalman", rpm: -1, HOST_WINDOW_MS: NaN }]) {
    const est = P.createSpeedEstimator(config);
    for (let i = 0; i <= 100; i++) est.push(at1(2 * i, 1000 * i));
    const r = est.push(at1(202, 101000));
    assert.ok(Math.abs(r.ratio - 1) < 0.002, `${JSON.stringify(config)}: ${r.ratio}`);
  }
});

test("D22: the default filter is the one the plan's pick rule chooses on the bench, and both meet the acceptance", () => {
  const { files: bench, cleanup } = benchInputs();
  try {
    const ab = measure(P, bench, { FILTER: "alpha-beta" });
    const euro = measure(P, bench, { FILTER: "one-euro" });
    const lags = `scratch lag: alpha-beta ${ab.scratch.lagMs} ms, one-euro ${euro.scratch.lagMs} ms`;
    assert.equal(P.DEFAULTS.FILTER, pick(ab, euro), lags);
    for (const [name, m] of [["alpha-beta", ab], ["one-euro", euro]]) {
      assert.ok(m.constant33.peak <= 0.001, `${name}: tuned to half the ±0.002 acceptance (${m.constant33.peak})`);
      assert.equal(m.scratch.falseBackspin, 0, `${name}: no false backspin in the scratch`);
    }
  } finally {
    cleanup();
  }
});

test("rane-one-platter.js names the chosen filter as D22", () => {
  const src = readFileSync(new URL("../mapping/rane-one-platter.js", import.meta.url), "utf8");
  assert.ok(/D22/.test(src), "the source cites D22");
  const decisions = readFileSync(new URL("../docs/decisions.md", import.meta.url), "utf8");
  assert.ok(/\*\*D22 \*default\*/.test(decisions), "docs/decisions.md records D22 *default*");
});

// M5-05 (docs/research/2026-10-24-census-analysis.md § Motor): the motor at pitch centre on both decks, from the
// census's 65 s motor takes, over 4-63 s (after the Play press and spin-up). Take 21 is deck 2 forward; take 15 is
// deck 1 with its reverse pad on (Michael's note on take 18), so it is the same motor run mirrored.
const CENSUS = new URL("../captures/2026-10-23-census/", import.meta.url).pathname;
const MOTOR = [
  // take, deck, sign, the span's device-timed ratio (tools/platter-windows <take> --deck N --from 4 --to 63)
  ["21-motor-d2-33.jsonl", 2, 1, 0.99820],
  ["15-motor-d1-33.jsonl", 1, -1, -0.99954],
];
for (const [take, deck, sign, measured] of MOTOR) {
  test(`census ${take} (deck ${deck}${sign < 0 ? ", reverse on" : ""}): the motor phase holds ${sign < 0 ? "-" : ""}1.00 ± 0.01; measured ${measured} (${(Math.abs(measured) * 100 / 3).toFixed(2)} rpm)`, () => {
    const w = platterWindows(P, readJsonl(CENSUS + take), { deck, windowMs: 1000, fromUs: 4e6, toUs: 63e6 });
    assert.equal(w.windows.length, 59);
    assert.ok(Math.abs(w.span.deviceRatio - measured) <= 0.0002, `span device ratio ${w.span.deviceRatio}`);
    assert.ok(Math.abs(w.span.hostRatio - measured) <= 0.0005, `span host ratio ${w.span.hostRatio}`);
    for (const x of w.windows) {
      assert.ok(Math.abs(x.deviceRatio - sign) <= 0.01, `1 s window at ${S(x.fromUs)} s: device ${x.deviceRatio}`);
      assert.ok(Math.abs(x.est.mean - sign) <= 0.01, `1 s window at ${S(x.fromUs)} s: estimator mean ${x.est.mean}`);
    }
  });
}

test("census 15 and 21: every estimator update in 4-63 s is within ±0.01 of ±1 on deck 1 and within TAKEOVER_TOL on deck 2's sags", () => {
  const off = (take, deck, sign, tol) => runEstimator(P, readJsonl(CENSUS + take), undefined, deck).out
    .filter((r) => r.t >= 4e6 && r.t < 63e6 && Math.abs(r.ratio - sign) > tol);
  // Deck 1: none. The two spurious -1 markers on a backward pass through CC 0 (§ Platter format: 5.207 and 37.989 s)
  // read -0.172 for one update each until M5-07's MARKER_GLITCH_FRACTION; now the estimator holds the timed ratio.
  const d1 = off("15-motor-d1-33.jsonl", 1, -1, 0.01);
  assert.deepEqual(d1.map((r) => S(r.t).toFixed(3)), []);
  // Deck 2 sags down to 0.9755 (4.8-5.2 s) but never by TAKEOVER_TOL (0.03).
  assert.deepEqual(off("21-motor-d2-33.jsonl", 2, 1, P.DEFAULTS.TAKEOVER_TOL), []);
  assert.ok(off("21-motor-d2-33.jsonl", 2, 1, 0.02).length > 0, "deck 2 does sag by more than 2 %");
});
