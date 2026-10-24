// The platter decoder (M4-03): unwraps the CC-6 tick counter (mod 128) and the 14-bit pitch-bend timestamp
// (mod 16384, unsigned, with 16382/16383 as saturation markers) and pairs each CC with its pitch bend into one
// sample. Spec: docs/plans/2026-10-19-M4-platter-core.md, Decoder. Capture: captures/2026-10-19-quick/platter.jsonl.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJsonl } from "../tools/lib/jsonl.mjs";
import { loadPlatter, plain, QUICK_CAPTURE } from "./helpers/load-platter.mjs";

const P = loadPlatter();
const CAPTURE = QUICK_CAPTURE;

const CC = (d2) => [0xb0, 6, d2];
const PB = (value) => [0xe0, value & 0x7f, value >> 7];

// Feeds a CC and its pitch bend at the same host time; returns the sample the pitch bend completes.
function pair(dec, ccValue, pbValue, t) {
  assert.equal(dec.feed(...CC(ccValue), t), null, "a CC alone is held as pending");
  return plain(dec.feed(...PB(pbValue), t));
}

// The tick delta a CC step adds, starting a fresh decoder at `from` and stepping to `to`.
function tickStep(from, to) {
  const dec = P.createDecoder();
  assert.deepEqual(pair(dec, from, 0, 0), { ticks: 0, timer: 0, hostTimeUs: 0 });
  return pair(dec, to, 1411, 1000).ticks;
}

// The timer delta a pitch-bend step adds.
function timerStep(from, to) {
  const dec = P.createDecoder();
  pair(dec, 0, from, 0);
  return { timer: pair(dec, 2, to, 1000).timer, stats: plain(dec.stats()) };
}

test("CC 6 unwraps mod 128: 127 → 0 is +1, 0 → 127 is -1, 126 → 1 is +3, 1 → 126 is -3", () => {
  assert.equal(tickStep(127, 0), 1);
  assert.equal(tickStep(0, 127), -1);
  assert.equal(tickStep(126, 1), 3);
  assert.equal(tickStep(1, 126), -3);
});

test("a CC step is signed in [-64, 63]: +63 stays +63, +64 reads as -64", () => {
  assert.equal(tickStep(0, 63), 63);
  assert.equal(tickStep(0, 64), -64);
  assert.equal(tickStep(10, 10), 0);
});

test("ticks accumulate from the first CC, which reads 0", () => {
  const dec = P.createDecoder();
  assert.equal(pair(dec, 100, 0, 0).ticks, 0);
  assert.equal(pair(dec, 102, 2822, 1000).ticks, 2);
  assert.equal(pair(dec, 126, 5644, 2000).ticks, 26);
  assert.equal(pair(dec, 2, 8466, 3000).ticks, 30);
  assert.equal(pair(dec, 127, 11288, 4000).ticks, 27);
});

test("the timestamp unwraps unsigned mod 16384: 16383 → 0 is +1, and wraps keep counting up", () => {
  assert.equal(timerStep(16383, 0).timer, 1);
  assert.equal(timerStep(15000, 2000).timer, 3384);
  assert.equal(timerStep(0, 16381).timer, 16381, "16381 is the largest real delta");
});

test("0 → 16383 is -1 and 16382 is -2: saturation markers, counted", () => {
  const minusOne = timerStep(0, 16383);
  assert.equal(minusOne.timer, -1);
  assert.equal(minusOne.stats.markers, 1);
  const minusTwo = timerStep(5, 3);
  assert.equal(minusTwo.timer, -2);
  assert.equal(minusTwo.stats.markers, 1);
  assert.equal(minusTwo.stats.timerErrors, 0);
});

test("the first pitch bend is the reference (timer 0) and the timer is a plain cumulative counter", () => {
  const dec = P.createDecoder();
  assert.equal(pair(dec, 0, 9000, 0).timer, 0);
  assert.equal(pair(dec, 2, 9000 + 2822, 1000).timer, 2822);
  assert.equal(pair(dec, 3, 9000 + 2822 - 1, 7000).timer, 2821, "a marker adds -1 to the running count");
  assert.equal(pair(dec, 5, 9000 + 2822 - 1 + 2822, 8000).timer, 5643);
});

test("a timestamp that did not advance is an unwrap error: counted, and it adds the -1 marker", () => {
  const { timer, stats } = timerStep(7000, 7000);
  assert.equal(timer, -1);
  assert.equal(stats.timerErrors, 1);
  assert.equal(stats.markers, 0);
});

test("a pitch bend with no preceding CC is dropped and counted", () => {
  const dec = P.createDecoder();
  assert.equal(dec.feed(...PB(1000), 0), null);
  assert.equal(dec.stats().orphanPitchBends, 1);
  assert.equal(dec.stats().samples, 0);
  pair(dec, 0, 2411, 500);
  assert.equal(dec.feed(...PB(3822), 1000), null, "a second pitch bend after a pair has no CC either");
  assert.equal(dec.stats().orphanPitchBends, 2);
  assert.equal(dec.stats().samples, 1);
});

test("a pitch bend more than 2 ms after its CC is dropped; the CC comes out with timer null", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 0);
  assert.equal(dec.feed(...CC(2), 10_000), null);
  assert.deepEqual(plain(dec.feed(...PB(2822), 12_001)), { ticks: 2, timer: null, hostTimeUs: 10_000 });
  assert.equal(dec.stats().orphanPitchBends, 1);
  assert.equal(dec.stats().nullTimers, 1);
  assert.equal(dec.pending(), false);
});

test("a pitch bend exactly 2 ms after its CC still pairs", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 0);
  dec.feed(...CC(2), 10_000);
  assert.deepEqual(plain(dec.feed(...PB(2822), 12_000)), { ticks: 2, timer: 2822, hostTimeUs: 10_000 });
  assert.equal(dec.stats().orphanPitchBends, 0);
});

test("a dropped pitch bend still moves the device clock on, so later timers keep the device's time", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 0);
  dec.feed(...CC(2), 1000);
  dec.feed(...PB(10_000), 4000); // late: CC emitted with timer null, pitch bend dropped
  assert.equal(pair(dec, 4, 12_000, 5000).timer, 12_000);
  assert.equal(dec.feed(...PB(14_000), 5500), null); // orphan
  assert.equal(pair(dec, 6, 16_000, 6000).timer, 16_000);
});

test("two CCs without a pitch bend give two samples with timer null", () => {
  const dec = P.createDecoder();
  assert.equal(dec.feed(...CC(10), 0), null);
  assert.deepEqual(plain(dec.feed(...CC(12), 1000)), { ticks: 0, timer: null, hostTimeUs: 0 });
  assert.equal(dec.pending(), true);
  assert.deepEqual(plain(dec.flush(5000)), { ticks: 2, timer: null, hostTimeUs: 1000 });
  assert.equal(dec.pending(), false);
  assert.equal(dec.stats().samples, 2);
  assert.equal(dec.stats().nullTimers, 2);
});

test("after a null-timer sample the next pair's delta is taken from the last pitch bend seen", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 16000, 0);
  dec.feed(...CC(2), 1000);
  dec.feed(...CC(4), 2000); // the CC at 1000 had no pitch bend
  assert.deepEqual(plain(dec.feed(...PB((16000 + 5644) % 16384), 2000)), { ticks: 4, timer: 5644, hostTimeUs: 2000 });
});

test("flush emits a pending CC only once it is older than the pair window; pending() tracks it", () => {
  const dec = P.createDecoder();
  assert.equal(dec.pending(), false);
  assert.equal(dec.flush(0), null);
  dec.feed(...CC(5), 1000);
  assert.equal(dec.pending(), true);
  assert.equal(dec.flush(3000), null, "exactly 2 ms: its pitch bend may still come");
  assert.equal(dec.pending(), true);
  assert.deepEqual(plain(dec.flush(3001)), { ticks: 0, timer: null, hostTimeUs: 1000 });
  assert.equal(dec.pending(), false);
  assert.equal(dec.flush(9000), null);
  assert.equal(dec.feed(...PB(100), 9000), null, "its pitch bend after the flush is an orphan");
  assert.equal(dec.stats().orphanPitchBends, 1);
});

test("a real delta after a host gap over 20 ms is untrusted: counted, adds -1, keeps the raw reference", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 0);
  const late = pair(dec, 2, 3000, 20_001);
  assert.equal(late.timer, -1);
  assert.equal(dec.stats().untrustedTimers, 1);
  assert.equal(dec.stats().markers, 0);
  assert.equal(pair(dec, 4, 3000 + 2822, 21_001).timer, 2821);
  assert.equal(pair(dec, 6, 3000 + 2822 + 2822, 41_001).timer, 5643, "exactly 20 ms is still trusted");
  assert.equal(dec.stats().untrustedTimers, 1);
});

test("config selects the deck's channel and CC and overrides the windows; config is not mutated", () => {
  const config = Object.freeze({ ccStatus: 0xb1, cc: 7, pbStatus: 0xe1, PAIR_WINDOW_US: 500, unknownKey: 1 });
  const dec = P.createDecoder(config);
  assert.equal(dec.feed(...CC(1), 0), null);
  assert.equal(dec.feed(...PB(0), 0), null);
  assert.equal(dec.stats().malformed, 2, "deck 1's messages are not this decoder's");
  assert.equal(dec.feed(0xb1, 7, 3, 0), null);
  assert.deepEqual(plain(dec.feed(0xe1, 0, 0, 0)), { ticks: 0, timer: 0, hostTimeUs: 0 });
  dec.feed(0xb1, 7, 5, 1000);
  assert.deepEqual(plain(dec.feed(0xe1, 1, 0, 1501)), { ticks: 2, timer: null, hostTimeUs: 1000 });
});

test("a bad config falls back to the defaults", () => {
  for (const config of [undefined, null, "x", 5, [], { cc: 300, ccStatus: "B0", PAIR_WINDOW_US: -1 }]) {
    const dec = P.createDecoder(config);
    assert.equal(dec.feed(...CC(0), 0), null);
    assert.deepEqual(plain(dec.feed(...PB(0), 2000)), { ticks: 0, timer: 0, hostTimeUs: 0 }, JSON.stringify(config));
  }
});

test("malformed input returns null without throwing, is counted, and leaves the state untouched", () => {
  const dec = P.createDecoder();
  pair(dec, 10, 100, 1000);
  dec.feed(...CC(12), 2000);
  const evil = { valueOf() { throw new Error("boom"); } };
  const bad = [
    [],
    [undefined, undefined, undefined, undefined],
    [NaN, 6, 12, 2000],
    [0xb0, NaN, 12, 2000],
    [0xb0, 6, NaN, 2000],
    [0xb0, 6, 12, NaN],
    [0xb0, 6, 12, Infinity],
    [0x90, 0, 127, 2000], // note on: not a configured status
    [0x90, 0, 127, 9000], // a later rejected message must not move the host clock on either
    [0xb0, 7, 12, 2000], // another CC
    [0xb0, 6, 128, 2000],
    [0xb0, 6, -1, 2000],
    [0xb0, 6, 1.5, 2000],
    [0xe0, 128, 0, 2000],
    [0x1b0, 6, 12, 2000],
    ["176", "6", "12", "2000"],
    [evil, evil, evil, evil],
    [0xb0n, 6n, 12n, 2000n],
  ];
  for (const args of bad) assert.equal(dec.feed(...args), null, String(args));
  assert.equal(dec.flush(NaN), null);
  assert.equal(dec.flush("2000"), null);
  assert.equal(dec.stats().malformed, bad.length + 2);
  assert.equal(dec.stats().clockSteps, 0);
  assert.equal(dec.pending(), true);
  assert.deepEqual(plain(dec.feed(...PB(100 + 1411), 2000)), { ticks: 2, timer: 1411, hostTimeUs: 2000 });
  assert.equal(dec.stats().samples, 2);
});

test("stats() is a copy with every counter", () => {
  const dec = P.createDecoder();
  const s = plain(dec.stats());
  assert.deepEqual(s, {
    samples: 0, orphanPitchBends: 0, nullTimers: 0, markers: 0, timerErrors: 0, untrustedTimers: 0, malformed: 0,
    clockSteps: 0, glitchMarkers: 0, maxShrink: 0, maxShrinkUs: null, maxGapShrink: 0, maxGapShrinkUs: null,
  });
  dec.stats().samples = 99;
  assert.equal(dec.stats().samples, 0);
});

test("a marker or untrusted delta on a dropped pitch bend leaves the next sample untimed", () => {
  // Orphan marker: the device said "5.8 ms or more", so the next pair must not look cleanly timed.
  const a = P.createDecoder();
  pair(a, 0, 0, 0);
  assert.equal(a.feed(...PB(16383), 1000), null);
  const s = pair(a, 20, 1411, 7000);
  assert.ok(s.timer <= 0, `timer ${s.timer} must not rise above the previous sample's 0`);
  assert.equal(pair(a, 22, 1411 + 2822, 8000).timer, s.timer + 2822, "the pair after that is timed again");
  // Late pitch bend after an untrusted host gap.
  const b = P.createDecoder();
  pair(b, 0, 0, 0);
  b.feed(...CC(2), 50_000);
  b.feed(...PB(3000), 53_000); // late (3 ms) and 53 ms after the previous pitch bend: untrusted
  assert.equal(b.stats().untrustedTimers, 1);
  const t = pair(b, 4, 4411, 54_000);
  assert.ok(t.timer <= 0, `timer ${t.timer} must not rise above the previous timed sample's 0`);
  // A real delta on a dropped pitch bend taints nothing.
  const c = P.createDecoder();
  pair(c, 0, 0, 0);
  c.feed(...PB(1411), 1000);
  assert.equal(pair(c, 4, 2822, 2000).timer, 2822);
});

test("a sample whose timer was not trusted says so (untrusted: true); a marker's sample doesn't (M4-05, D23)", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 0);
  assert.deepEqual(pair(dec, 2, 3000, 30_000), { ticks: 2, timer: -1, hostTimeUs: 30_000, untrusted: true });
  assert.deepEqual(pair(dec, 3, 2999, 60_000), { ticks: 3, timer: -2, hostTimeUs: 60_000 }, "a marker after a gap");
  assert.deepEqual(pair(dec, 4, 2999 + 1411, 61_000), { ticks: 4, timer: 1409, hostTimeUs: 61_000 });
  // A zero delta within 20 ms (an unwrap error) has no device time either.
  assert.equal(pair(dec, 5, 2999 + 1411, 62_000).untrusted, true);
  // Tainted by an untrusted dropped pitch bend: untrusted too. By a dropped marker: not.
  const b = P.createDecoder();
  pair(b, 0, 0, 0);
  b.feed(...CC(2), 50_000);
  b.feed(...PB(3000), 53_000);
  assert.equal(pair(b, 4, 4411, 54_000).untrusted, true);
  const c = P.createDecoder();
  pair(c, 0, 0, 0);
  assert.equal(c.feed(...PB(16383), 1000), null);
  assert.equal(pair(c, 20, 1411, 7000).untrusted, undefined);
});

test("a zero timestamp delta after a host gap over 20 ms is untrusted, not an unwrap error", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 500, 0);
  assert.equal(pair(dec, 2, 500, 1_000_000).timer, -1);
  assert.equal(dec.stats().timerErrors, 0);
  assert.equal(dec.stats().untrustedTimers, 1);
});

test("a host clock stepping backwards is absorbed: counted, and time carries on from where it was (D21)", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 5_000_000);
  // The wall clock steps back 1 s; the next 3 pairs are 1 ms apart in the new clock.
  assert.deepEqual(pair(dec, 2, 2822, 4_000_000), { ticks: 2, timer: 2822, hostTimeUs: 5_000_000 });
  assert.deepEqual(pair(dec, 4, 5644, 4_001_000), { ticks: 4, timer: 5644, hostTimeUs: 5_001_000 });
  assert.equal(dec.stats().clockSteps, 1);
  dec.feed(...CC(6), 4_002_000);
  assert.equal(dec.flush(4_002_500), null, "the pair window runs on the absorbed clock");
  assert.deepEqual(plain(dec.flush(4_004_001)), { ticks: 6, timer: null, hostTimeUs: 5_002_000 });
  assert.equal(dec.flush(3_000_000), null, "a flush can step the clock too");
  assert.equal(dec.stats().clockSteps, 2);
  assert.equal(dec.stats().malformed, 0);
  assert.equal(pair(dec, 8, 8466, 3_001_000).hostTimeUs, 5_005_001);
});

test("a config whose getters throw falls back to the defaults instead of throwing", () => {
  const evil = new Proxy({}, { get() { throw new Error("boom"); } });
  const dec = P.createDecoder(evil);
  assert.equal(dec.feed(...CC(0), 0), null);
  assert.deepEqual(plain(dec.feed(...PB(0), 0)), { ticks: 0, timer: 0, hostTimeUs: 0 });
});

test("two decoders share no state", () => {
  const a = P.createDecoder();
  const b = P.createDecoder();
  pair(a, 0, 0, 0);
  pair(a, 2, 2822, 1000);
  assert.equal(b.pending(), false);
  assert.equal(b.stats().samples, 0);
  assert.equal(pair(b, 50, 7, 0).ticks, 0);
});

test("the quick capture decodes to 29323 samples, its net ticks and zero timer unwrap errors", () => {
  const records = readJsonl(CAPTURE);
  // Independent reference: the signed CC-6 deltas and the unsigned timestamp deltas (16382/16383 = -2/-1).
  let lastCc = null, lastPb = null, netTicks = 0, netTimer = 0, markers = 0;
  for (const r of records) {
    if (r.type === "cc" && r.d1 === 6) {
      if (lastCc !== null) netTicks += ((r.value - lastCc + 64) % 128 + 128) % 128 - 64;
      lastCc = r.value;
    } else if (r.type === "pb") {
      if (lastPb !== null) {
        const u = (r.value - lastPb + 16384) % 16384;
        netTimer += u >= 16382 ? u - 16384 : u;
        if (u >= 16382) markers++;
      }
      lastPb = r.value;
    }
  }
  assert.equal(netTicks, 43547, "docs/plans/2026-10-19-M4-platter-core.md, Real-capture check");

  const dec = P.createDecoder();
  const samples = [];
  for (const r of records) {
    const bytes = Buffer.from(r.bytes, "hex");
    const s = dec.feed(bytes[0], bytes[1], bytes[2], r.t_us);
    if (s !== null) samples.push(plain(s));
  }
  const tail = dec.flush(records.at(-1).t_us + 1_000_000);
  if (tail !== null) samples.push(plain(tail));

  assert.equal(samples.length, 29323);
  assert.equal(samples.at(-1).ticks, netTicks);
  assert.equal(samples.at(-1).timer, netTimer);
  assert.ok(samples.every((s) => Number.isInteger(s.ticks) && Number.isInteger(s.timer)));
  const { maxShrink, maxShrinkUs, maxGapShrink, maxGapShrinkUs, ...counters } = plain(dec.stats());
  assert.deepEqual(counters, {
    samples: 29323, orphanPitchBends: 0, nullTimers: 0, markers, timerErrors: 0, untrustedTimers: 0,
    malformed: 4, // the two note-0 presses (on + off), which are not platter messages
    clockSteps: 0, glitchMarkers: 0, // M5-07: the quick capture has no mis-timed -1
  });
  // The WRAP_JUMP note's 1.40x (M4-08 review #1), now kept by the decoder (M5-08).
  assert.equal(maxShrink.toFixed(2), "1.40");
  assert.equal(maxShrinkUs, 41319000);
  assert.ok(maxGapShrink > 1 && maxGapShrink < P.DEFAULTS.WRAP_JUMP && maxGapShrinkUs !== null, `${maxGapShrink}`);
  assert.equal(markers, 281);
  const ccTimes = records.filter((r) => r.type === "cc").map((r) => r.t_us);
  assert.deepEqual(samples.map((s) => s.hostTimeUs), ccTimes);
});

// M4-08 review #1: a run of lost messages spanning more than the timestamp's 5.8 ms wraps its delta mod 16384, yet
// a host gap under TIMER_GAP_MAX_US let it through as a timed delta (5-19 lost pairs at 33 1/3 read 2.8-29.8x).
// The capture's per-tick device interval never shrinks more than 1.40x from one timed delta to the next; a wrap
// always shrinks it 2x or more, so such a delta after a host gap is untrusted.
function steady(dec, n) {
  let cc = 0;
  let pb = 0;
  let t = 0;
  for (let i = 0; i < n; i++) {
    cc = (cc + 2) % 128;
    pb = (pb + 2822) % 16384;
    t += 1000;
    pair(dec, cc, pb, t);
  }
  return { cc, pb, t };
}

test("a timestamp wrap hidden by a run of lost pairs under TIMER_GAP_MAX_US is untrusted, not timed", () => {
  for (const lost of [5, 6, 8, 12, 19]) {
    const dec = P.createDecoder();
    const s = steady(dec, 20);
    const dTicks = 2 * (lost + 1);
    const sample = pair(dec, (s.cc + dTicks) % 128, (s.pb + Math.round(dTicks * 1411.2)) % 16384, s.t + 1000 * (lost + 1));
    assert.equal(sample.untrusted, true, `${lost} lost pairs`);
    assert.equal(dec.stats().untrustedTimers, 1, `${lost} lost pairs`);
  }
});

test("a real speed change after a host gap stays timed: 1.4x faster after 7 ms, or 3x slower", () => {
  for (const [dTicks, counts] of [[14, Math.round((14 * 1411.2) / 1.4) % 16384], [2, 3 * 2822]]) {
    const dec = P.createDecoder();
    const s = steady(dec, 20);
    const sample = pair(dec, (s.cc + dTicks) % 128, (s.pb + counts) % 16384, s.t + 7000);
    assert.equal(sample.untrusted, undefined, `${dTicks} ticks in ${counts} counts`);
    assert.equal(dec.stats().untrustedTimers, 0);
  }
});

// M4-08 review #2: the glue's heartbeats must be timed on the decoder's absorbed clock (D21), so the decoder
// exposes it. now() never runs backwards and agrees with the samples' hostTimeUs.
test("now(hostTimeUs) returns the absorbed host clock: a 1 s step back carries on from the last time", () => {
  const dec = P.createDecoder();
  pair(dec, 0, 0, 1_000_000);
  assert.equal(dec.now(1_001_000), 1_001_000);
  assert.equal(dec.now(1_000), 1_001_000, "the step back is absorbed");
  assert.equal(dec.now(21_000), 1_021_000, "and time runs on from there");
  assert.equal(pair(dec, 2, 2822, 22_000).hostTimeUs, 1_022_000, "samples share the clock");
  assert.equal(dec.stats().clockSteps, 1);
  for (const bad of [undefined, NaN, "1", Infinity]) assert.equal(dec.now(bad), null);
});

// M5-04: the census hand takes (captures/2026-10-23-census/, docs/research/2026-10-24-census-analysis.md § Platter
// format). Deck N's platter is CC 6 + pitch bend on channel N. The net ticks are tools/analyze-platter's over the
// whole take (09: +36,008; 13 --deck 2: +35,987), so the decoder agrees with the tool the document quotes.
const CENSUS = new URL("../captures/2026-10-23-census/", import.meta.url).pathname;
function decodeTake(name, deck) {
  const records = readJsonl(CENSUS + name);
  const dec = P.createDecoder({ ccStatus: 0xb0 | (deck - 1), pbStatus: 0xe0 | (deck - 1) });
  let last = null;
  for (const r of records) {
    const b = Buffer.from(r.bytes, "hex");
    last = dec.feed(b[0], b[1], b[2], r.t_us) ?? last;
  }
  last = dec.flush(records.at(-1).t_us + 1_000_000) ?? last;
  return { ticks: last?.ticks ?? 0, stats: plain(dec.stats()) };
}

test("census take 09 (deck 1, ten turns) decodes with 0 timer unwrap errors and net ticks +36,008, the tool's", () => {
  const { ticks, stats } = decodeTake("09-hand-d1-ten.jsonl", 1);
  assert.equal(stats.timerErrors, 0);
  assert.equal(ticks, 36008, "the feature allows ±8; the decoder matches exactly, start backlog (+14) included");
  assert.equal(stats.samples, 12783);
});

test("census take 13 (deck 2 on channel 2, ten turns) decodes with 0 timer unwrap errors and net ticks +35,987, the tool's", () => {
  const { ticks, stats } = decodeTake("13-hand-d2-ten.jsonl", 2);
  assert.equal(stats.timerErrors, 0);
  assert.equal(ticks, 35987);
  assert.equal(stats.samples, 13160);
  assert.equal(decodeTake("13-hand-d2-ten.jsonl", 1).stats.samples, 0, "deck 1's channel holds none of it");
});

test("census take 12 (deck 2, slow turns) decodes with 0 timer unwrap errors", () => {
  const { ticks, stats } = decodeTake("12-hand-d2-slow.jsonl", 2);
  assert.equal(stats.timerErrors, 0);
  assert.equal(stats.samples, 6631);
  assert.equal(ticks, -4, "one turn forward and back to the mark: tools/analyze-platter --deck 2 nets -4");
});

// M5-07 (§ Platter format, "Exception"): a -1 on a backward pass through CC 0 at speed, ~1 ms after the message
// before it, whose timed neighbour puts it far under the limit, is a mis-timed message, not saturation: census 08 at
// 4.284 s, 15 at 5.207 and 37.989 s. The decoder tells it by the previous timed delta alone (causal): its per-tick
// interval × this message's ticks under MARKER_GLITCH_FRACTION (0.25) of TIMER_MARKER_MIN, within half the
// timestamp's span (2.9 ms) of host time. Its sample is `untrusted`, so the estimator keeps the timed ratio.
function backwardRun(dec, { n = 6, perMsg = 2823, gapUs = 1000 } = {}) {
  // n pairs 2 ticks apart going backward through CC 0, perMsg counts and gapUs of host time apart, from t = 0.
  let cc = 2 * n, pb = 1000, t = 0, s = null;
  for (let i = 0; i < n; i++, cc -= 2, pb += perMsg, t += gapUs) s = pair(dec, cc & 0x7f, pb & 0x3fff, t);
  return { cc: cc + 2, pb: pb - perMsg, t: t - gapUs, last: s };
}

test("M5-07: a -1 ~1 ms after a fast timed delta is a mis-timed message: untrusted, counted apart, not a marker", () => {
  const dec = P.createDecoder();
  const r = backwardRun(dec);
  assert.equal(r.last.untrusted, undefined, "the run itself is timed");
  const glitch = pair(dec, (r.cc - 2) & 0x7f, (r.pb - 1) & 0x3fff, r.t + 1000);
  assert.equal(glitch.untrusted, true, "untrusted, so the estimator holds the timed ratio");
  assert.equal(typeof glitch.timer, "number", "a timer is still given");
  const s = dec.stats();
  assert.equal(s.glitchMarkers, 1);
  assert.equal(s.markers, 0);
  assert.equal(s.untrustedTimers, 0, "untrustedTimers stays the host-gap and wrap count");
  const after = pair(dec, (r.cc - 4) & 0x7f, (r.pb - 1 + 2824) & 0x3fff, r.t + 2000);
  assert.equal(after.untrusted, undefined, "the next delta is timed again");
  assert.equal(after.timer - glitch.timer, 2824);
});

test("M5-07: a -1 stays a saturation marker after a host gap of 2.9 ms or more, a slow delta, or a marker", () => {
  const cases = [
    ["host gap 3 ms", (dec, r) => pair(dec, (r.cc - 2) & 0x7f, (r.pb - 1) & 0x3fff, r.t + 3000)],
    ["2 ticks after 2,100 counts per tick (0.26 of the limit)", (dec) => {
      const r = backwardRun(dec, { perMsg: 4200 });
      return pair(dec, (r.cc - 2) & 0x7f, (r.pb - 1) & 0x3fff, r.t + 1000);
    }],
    ["after another -1", (dec, r) => {
      pair(dec, (r.cc - 2) & 0x7f, (r.pb - 1) & 0x3fff, r.t + 6000);
      return pair(dec, (r.cc - 4) & 0x7f, (r.pb - 2) & 0x3fff, r.t + 7000);
    }],
  ];
  for (const [name, step] of cases) {
    const dec = P.createDecoder();
    const r = backwardRun(dec);
    const s = step(dec, r);
    assert.equal(s.untrusted, undefined, name);
    assert.equal(dec.stats().glitchMarkers, 0, name);
    assert.ok(dec.stats().markers >= 1, name);
  }
});

test("M5-07: MARKER_GLITCH_FRACTION 0 turns the rule off; an invalid value falls back to 0.25", () => {
  assert.equal(P.DEFAULTS.MARKER_GLITCH_FRACTION, 0.25);
  for (const [config, glitches] of [[{ MARKER_GLITCH_FRACTION: 0 }, 0], [{ MARKER_GLITCH_FRACTION: -1 }, 1],
    [{ MARKER_GLITCH_FRACTION: "x" }, 1], [{ MARKER_GLITCH_FRACTION: 1.5 }, 1]]) {
    const dec = P.createDecoder(config);
    const r = backwardRun(dec);
    pair(dec, (r.cc - 2) & 0x7f, (r.pb - 1) & 0x3fff, r.t + 1000);
    assert.equal(dec.stats().glitchMarkers, glitches, JSON.stringify(config));
  }
});

test("M5-07: census 08 has 1 mis-timed -1 and 15 has 2 (the three of § Platter format); every other platter take 0", () => {
  const counts = {};
  for (const [take, deck] of [
    ["07-hand-d1-slow", 1], ["08-hand-d1-fast", 1], ["09-hand-d1-ten", 1], ["10-hand-d1-touch", 1], ["11-hand-d1-alt", 1],
    ["15-motor-d1-33", 1], ["17-motor-d1-hold", 1], ["18-motor-d1-backspin", 1], ["19-motor-d1-stop-min", 1],
    ["20-motor-d1-stop-max", 1], ["23-pitch-d1", 1], ["25-motor-toggle", 1], ["12-hand-d2-slow", 2],
    ["13-hand-d2-ten", 2], ["14-hand-d2-touch", 2], ["21-motor-d2-33", 2], ["24-pitch-d2", 2], ["29-hand-d2-fast", 2],
    ["30-hand-d2-alt", 2], ["31-motor-d2-hold", 2], ["32-motor-d2-backspin", 2], ["33-motor-d2-stop-min", 2],
    ["34-motor-d2-stop-max", 2],
  ]) {
    const n = decodeTake(`${take}.jsonl`, deck).stats.glitchMarkers;
    if (n !== 0) counts[take] = n;
  }
  assert.deepEqual(counts, { "08-hand-d1-fast": 1, "15-motor-d1-33": 2 });
});

// M5-08: WRAP_JUMP (M4-08 review #1) on the census. The decoder keeps the largest shrink of the per-tick device
// interval from one timed delta to the next (maxShrink) and the largest after a host gap of 2.9 ms or more, the
// only ones the wrap check judges (maxGapShrink), each with its host time.
const PLATTER_TAKES = [
  ["07-hand-d1-slow", 1], ["08-hand-d1-fast", 1], ["09-hand-d1-ten", 1], ["10-hand-d1-touch", 1], ["11-hand-d1-alt", 1],
  ["15-motor-d1-33", 1], ["17-motor-d1-hold", 1], ["18-motor-d1-backspin", 1], ["19-motor-d1-stop-min", 1],
  ["20-motor-d1-stop-max", 1], ["23-pitch-d1", 1], ["25-motor-toggle", 1], ["26-strip", 1], ["12-hand-d2-slow", 2],
  ["13-hand-d2-ten", 2], ["14-hand-d2-touch", 2], ["21-motor-d2-33", 2], ["24-pitch-d2", 2], ["29-hand-d2-fast", 2],
  ["30-hand-d2-alt", 2], ["31-motor-d2-hold", 2], ["32-motor-d2-backspin", 2], ["33-motor-d2-stop-min", 2],
  ["34-motor-d2-stop-max", 2],
];
const shrinkOf = (take, deck, fromUs = 0) => {
  const records = readJsonl(`${CENSUS}${take}.jsonl`).filter((r) => r.t_us >= fromUs);
  const dec = P.createDecoder({ ccStatus: 0xb0 | (deck - 1), pbStatus: 0xe0 | (deck - 1) });
  for (const r of records) {
    const b = Buffer.from(r.bytes, "hex");
    dec.feed(b[0], b[1], b[2], r.t_us);
  }
  const stats = plain(dec.stats());
  return { ...stats, at: stats.maxShrinkUs / 1e6, gapAt: stats.maxGapShrinkUs / 1e6 };
};

test("M5-08: the fast takes 08 and 29 shrink the per-tick interval under WRAP_JUMP after every gap, with 0 unwrap errors", () => {
  const W = P.DEFAULTS.WRAP_JUMP;
  for (const [take, deck] of [["08-hand-d1-fast", 1], ["29-hand-d2-fast", 2]]) {
    const s = shrinkOf(take, deck);
    assert.equal(s.timerErrors, 0, take);
    assert.equal(s.untrustedTimers, 0, `${take}: the wrap check never fired`);
    assert.ok(s.maxGapShrink > 1 && s.maxGapShrink < W, `${take}: ${s.maxGapShrink} after a gap`);
  }
  // Under 2.9 ms apart a fast scratch shrinks it further: 29's 2.63x at 1.359 s is the census's largest.
  const s29 = shrinkOf("29-hand-d2-fast", 2);
  assert.equal(s29.maxShrink.toFixed(2), "2.63");
  assert.equal(s29.at.toFixed(3), "1.359");
});

test("M5-08: over every platter take the largest shrink after a gap is 1.48x (32 at 3.387 s), under WRAP_JUMP 1.8", () => {
  let best = null, backlog = null;
  for (const [take, deck] of PLATTER_TAKES) {
    const s = shrinkOf(take, deck);
    if (best === null || s.maxGapShrink > best.s.maxGapShrink) best = { take, s };
    // Outside the start backlog (the first ms, messages sent before the port opened: 17 reads 21.44x there),
    // 29's fast scratch is the largest shrink of all, and 31's release from the hold (2.44x at 9.235 s) the next.
    const out = shrinkOf(take, deck, 1000);
    if (take !== "29-hand-d2-fast") assert.ok(out.maxShrink < 2.45, `${take}: ${out.maxShrink} at ${out.at} s`);
    if (s.maxShrink > out.maxShrink) assert.ok(s.at < 0.0015, `${take}: the larger shrink is in the backlog`);
    if (backlog === null || s.maxShrink > backlog.s.maxShrink) backlog = { take, s };
  }
  assert.equal(best.take, "32-motor-d2-backspin");
  assert.equal(best.s.maxGapShrink.toFixed(2), "1.48");
  assert.equal(best.s.gapAt.toFixed(3), "3.387");
  assert.equal(backlog.take, "17-motor-d1-hold");
  assert.equal(backlog.s.maxShrink.toFixed(2), "21.44");
  assert.equal(shrinkOf("29-hand-d2-fast", 2, 1000).maxShrink.toFixed(2), "2.63");
});
