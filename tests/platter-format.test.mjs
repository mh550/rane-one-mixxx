// tools/lib/platter-format.mjs (M5-04): the checks behind docs/research/2026-10-24-census-analysis.md § Platter
// format. The start backlog (messages the One held while the port was closed, delivered in the take's first ms),
// the saturation-marker check (spec §5 M5 check 2) and the once-per-revolution period of the per-tick interval
// (ticks per revolution without a mark). Every input here is synthetic, so each expected number is known exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLine, toRecord } from "../tools/lib/jsonl.mjs";
import {
  BACKLOG_US, LIMIT_US, SHRINK, platterSamples, startBacklog, markerCheck, revolutionPeriod,
} from "../tools/lib/platter-format.mjs";

const rec = (status, d1, d2, t_us) => JSON.parse(formatLine(toRecord({ status, data: [d1, d2] }, t_us)));

// [t_us, cc value, pitch-bend value] rows → M2 records of one deck (CC 6 then its pitch bend at the same time).
function records(rows, ch = 1) {
  const out = [];
  for (const [t, cc, pb] of rows) {
    out.push(rec(0xb0 | (ch - 1), 6, cc & 0x7f, t));
    out.push(rec(0xe0 | (ch - 1), pb & 0x7f, (pb >> 7) & 0x7f, t));
  }
  return out;
}

// A take built from per-message steps: [host gap µs, ticks, unsigned timer delta]; starts at t0 with CC 10, PB 0.
function take(steps, { t0 = 100_000, ch = 1 } = {}) {
  let t = t0, cc = 10, pb = 0;
  const rows = [[t, cc, pb]];
  for (const [gap, dTicks, u] of steps) {
    t += gap;
    cc = (((cc + dTicks) % 128) + 128) % 128;
    pb = (pb + u) % 16384;
    rows.push([t, cc, pb]);
  }
  return records(rows, ch);
}

test("the limit is 16,383 counts at 2,822,400 Hz (5.805 ms) and the backlog window is the take's first ms", () => {
  assert.equal(BACKLOG_US, 1000);
  assert.ok(Math.abs(LIMIT_US - 5804.6) < 0.1, String(LIMIT_US));
});

test("platterSamples pairs each CC 6 with the pitch bend after it, on the deck's channel only", () => {
  const recs = [...take([[1000, 2, 2800], [1000, -1, 16383]]), ...take([[1000, 5, 100]], { ch: 2 })];
  const s = platterSamples(recs, { ch: 1 });
  assert.deepEqual(s.map((x) => [x.t_us, x.cc, x.pos, x.dTicks, x.u, x.gapUs]), [
    [100_000, 10, 0, null, null, null], [101_000, 12, 2, 2, 2800, 1000], [102_000, 11, 1, -1, 16383, 1000],
  ]);
  assert.equal(platterSamples(recs, { ch: 2 }).length, 2);
});

test("startBacklog counts the messages of the take's first ms and the deck's net ticks among them", () => {
  const recs = [...take([[10, 1, 16383], [10, 1, 16383], [10, -1, 16383]], { t0: 0 }),
    ...take([[1000, 3, 3000]], { t0: 2_000_000 })];
  assert.deepEqual(startBacklog(recs, { ch: 1 }), { messages: 8, netTicks: 1 });
  assert.deepEqual(startBacklog(take([[1000, 1, 3000]]), { ch: 1 }), { messages: 0, netTicks: 0 });
});

test("markerCheck counts -1 and -2, lists deltas in 16,304-16,381 with their neighbours", () => {
  const recs = take([[3000, 1, 9000], [5900, 1, 16359], [6000, 1, 16383], [6000, 1, 16382], [3000, 1, 9000]]);
  const r = markerCheck(platterSamples(recs, { ch: 1 }));
  assert.equal(r.minus1, 1);
  assert.equal(r.minus2, 1);
  assert.deepEqual(r.band, [{ t_us: 108_900, u: 16359, before: 9000, after: 16383 }]);
  assert.equal(r.timedNeighbours, 0, "the -1's neighbours are a band delta (timed) and a -2 (not)");
  assert.deepEqual(r.under, []);
  assert.deepEqual(r.hostShort, []);
});

test("a -1 between timed neighbours ~1 ms per tick is put under 5.8 ms by them; one beside 5.7 ms ticks is not", () => {
  // the take 08 pattern: 2931 and 3011 per tick around a -1 (estimate 0.18 of the limit)
  const fast = markerCheck(platterSamples(take([[1000, -1, 2931], [1000, -1, 16383], [1000, -1, 3011]]), { ch: 1 }));
  assert.equal(fast.timedNeighbours, 1);
  assert.equal(fast.under.length, 1);
  assert.equal(fast.under[0].t_us, 102_000);
  assert.ok(Math.abs(fast.under[0].estimate - (2931 + 3011) / 2 / 16383) < 1e-9);
  assert.deepEqual([fast.under[0].before, fast.under[0].after, fast.under[0].dTicks, fast.under[0].wrap], [2931, 3011, -1, null]);
  // the same at CC 10 → 0 → 127 → 126: the -1 is on the backward pass through CC 0 (take 08 at 4.284 s, 15 twice)
  const wrapped = markerCheck(platterSamples(take([[1000, -10, 29310], [1000, -1, 16383], [1000, -1, 3011]]), { ch: 1 }));
  assert.equal(wrapped.under[0].wrap, "backward");
  const fwd = markerCheck(platterSamples(take([[1000, 117, 117 * 1411], [1000, 2, 16383], [1000, 2, 2822]]), { ch: 1 }));
  assert.equal(fwd.under[0].wrap, "forward");
  assert.equal(fast.hostShort.length, 1, "its host gap is 1 ms too");
  // a -1 carrying 2 ticks between 2-tick neighbours of 2 × 4000 counts: estimate 8000/16383 ≈ 0.49, which a 3.53x
  // speed change (the census maximum, take 29) could reach: listed in estimates, not under
  const two = markerCheck(platterSamples(take([[3000, 2, 8000], [3000, 2, 16383], [3000, 2, 8000]]), { ch: 1 }));
  assert.deepEqual(two.estimates, [8000 / 16383]);
  assert.deepEqual(two.under, []);
  const quarter = markerCheck(platterSamples(take([[3000, 2, 3800], [3000, 2, 16383], [3000, 2, 3800]]), { ch: 1 }));
  assert.equal(quarter.under.length, 1, "3800/16383 = 0.23 is under 1/4");
  // slow ticks near the limit: estimate 0.98, not under (needs < 1/1.4)
  const slow = markerCheck(platterSamples(take([[6000, 1, 16000], [6000, 1, 16383], [6000, 1, 16100]]), { ch: 1 }));
  assert.equal(slow.timedNeighbours, 1);
  assert.deepEqual(slow.under, []);
  assert.deepEqual(slow.hostShort, []);
  assert.equal(SHRINK, 4);
});

test("passes counts the samples that pass through CC 0 between timed neighbours, and how many are -1", () => {
  // CC 10 → 0 (−10) → 127 (−1, a −1) → 126, then 126 → 1 (+3, forward pass) → 2; then a pass whose next neighbour comes after a 25 ms gap
  const recs = take([[1000, -10, 29310], [1000, -1, 16383], [1000, -1, 3011], [1000, 3, 9000], [1000, 1, 3000],
    [1000, -2, 6000], [1000, -1, 3000], [25_000, -1, 3000]]);
  assert.deepEqual(markerCheck(platterSamples(recs, { ch: 1 })).passes,
    { backward: 1, forward: 1, backwardMinus1: 1, forwardMinus1: 0 });
});

test("a neighbour after a host gap over 20 ms or a zero-tick neighbour is not timed", () => {
  const gap = markerCheck(platterSamples(take([[25_000, 1, 2900], [1000, 1, 16383], [1000, 1, 2900]]), { ch: 1 }));
  assert.equal(gap.timedNeighbours, 0);
  const still = markerCheck(platterSamples(take([[1000, 0, 2900], [1000, 1, 16383], [1000, 1, 2900]]), { ch: 1 }));
  assert.equal(still.timedNeighbours, 0);
});

test("hostShort lists -1s whose host gap is under 5.8 ms, except in the start backlog (counted apart)", () => {
  const recs = [...take([[10, 1, 16383], [10, 1, 16383]], { t0: 0 }),
    ...take([[5000, 1, 16383], [7000, 1, 16383]], { t0: 2_000_000 })];
  const r = markerCheck(platterSamples(recs, { ch: 1 }));
  assert.equal(r.minus1, 4, "two in the backlog and two after the gap");
  assert.equal(r.backlogMarkers, 2);
  assert.deepEqual(r.hostShort, [{ t_us: 2_005_000, gapUs: 5000 }]);
});

test("markerCheck takes only samples in [fromUs, toUs)", () => {
  const recs = take([[1000, -1, 2931], [1000, -1, 16383], [1000, -1, 3011], [6000, 1, 16383]]);
  const r = markerCheck(platterSamples(recs, { ch: 1 }), { fromUs: 0, toUs: 103_000 });
  assert.equal(r.minus1, 1);
  assert.equal(r.under.length, 1);
});

// A motor whose per-tick device interval carries a once-per-revolution pattern of `period` ticks (an eccentric
// encoder disc would do this), 2 ticks per message, ~1 ms per message, `revs` revolutions. `noise` adds per-tick
// jitter of that fraction (a pseudo-random sequence from `seed`, so runs repeat); `ramp` slows it by that fraction over
// the take (speed drift, which the detrend must take out).
function motor(period, revs, { dir = 1, perTick = 1411, noise = 0, ramp = 0, seed = 12345 } = {}) {
  const steps = [];
  const ticks = Math.round(period * revs);
  let frac = 0;
  const rand = () => { // mulberry32: 32-bit integer steps, so the sequence is exact and has no short cycles
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
  for (let k = 0; k < ticks; k += 2) {
    let u = 0;
    for (const j of [k, k + 1]) {
      const ph = (2 * Math.PI * j) / period;
      u += perTick * (1 + (ramp * j) / ticks) * (1 + 0.004 * Math.sin(ph) + 0.002 * Math.sin(3 * ph + 1) + noise * rand());
    }
    frac += u;
    const whole = Math.round(frac);
    frac -= whole;
    steps.push([Math.round(whole / 2.8224), 2 * dir, whole]);
  }
  return platterSamples(take(steps), { ch: 1 });
}

test("revolutionPeriod finds a 3600-tick pattern at 3600 and a 3598-tick one at 3598, from a trial of 3600", () => {
  const a = revolutionPeriod(motor(3600, 30), { trial: 3600 });
  assert.ok(Math.abs(a.period - 3600) < 0.2, JSON.stringify(a));
  assert.ok(a.corr > 0.9, JSON.stringify(a));
  assert.ok(Math.abs(a.revs - 15) < 0.5, JSON.stringify(a));
  const b = revolutionPeriod(motor(3598, 30), { trial: 3600 });
  assert.ok(Math.abs(b.period - 3598) < 0.2, JSON.stringify(b));
  const c = revolutionPeriod(motor(3600, 30), { trial: 3598 });
  assert.ok(Math.abs(c.period - 3600) < 0.2, JSON.stringify(c));
});

// Jitter makes a random error, not a pull toward the trial: one noise sequence gives the same error from any trial
// (so trial independence on a real take says nothing about precision; sub-windows do, see the analysis document).
test("revolutionPeriod under jitter and a 3 % speed ramp: unbiased over 8 noise sequences, from either trial", () => {
  for (const [truth, trial] of [[3600, 3598], [3598, 3600]]) {
    const errs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
      revolutionPeriod(motor(truth, 30, { noise: 0.03, ramp: 0.03, seed }), { trial }).period - truth);
    const mean = errs.reduce((a, b) => a + b) / errs.length;
    assert.ok(Math.abs(mean) < 0.5, `${truth} from ${trial}: mean error ${mean}, ${errs}`);
    assert.ok(errs.every((e) => Math.abs(e) < 2.5), `${truth} from ${trial}: ${errs}`);
  }
  const ramp = revolutionPeriod(motor(3600, 30, { ramp: 0.03 }), { trial: 3598 });
  assert.ok(Math.abs(ramp.period - 3600) < 0.3, JSON.stringify(ramp));
});

test("revolutionPeriod reads a backward motor too (take 15 runs backward)", () => {
  const r = revolutionPeriod(motor(3600, 30, { dir: -1 }), { trial: 3600 });
  assert.ok(Math.abs(r.period - 3600) < 0.2, JSON.stringify(r));
});

test("revolutionPeriod says why it found nothing: under 4 revolutions of timed ticks, or a shift past the search", () => {
  assert.deepEqual(revolutionPeriod(motor(3600, 3), { trial: 3600 }), { period: null, reason: "short" });
  assert.deepEqual(revolutionPeriod([], { trial: 3600 }), { period: null, reason: "short" });
  assert.deepEqual(revolutionPeriod(motor(3600, 30), { trial: 3560 }), { period: null, reason: "shift" },
    "40 ticks/rev off: 600 ticks over 15 revs");
});
