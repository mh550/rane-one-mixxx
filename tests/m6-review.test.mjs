// M6 review (M6-09, .harness/runs/rane-one-mixxx-2026-10-24/reviews/M6-findings.md): one test per Important
// finding fixed, written red first. On the fake Mixxx (tests/helpers/fake-mixxx.mjs), which applies Mixxx 2.5.6's
// own slip/reverse side effects of beatlooproll and reverseroll.
//
// These tests need Mixxx 2.5.6's controller scripts from the org.mixxx.Mixxx Flatpak (or RANE_MIXXX_CONTROLLERS);
// when they are missing, each test is skipped with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { controllersDir, loadMapping } from "./helpers/fake-mixxx.mjs";

const { skip } = controllersDir();
const ROOT = new URL("..", import.meta.url).pathname;
const CENSUS = join(ROOT, "captures/2026-10-23-census");
const on = (ch, n) => [0x90 | (ch - 1), n, 127];
const off = (ch, n) => [0x80 | (ch - 1), n, 0];
const cc = (ch, n, v) => [0xb0 | (ch - 1), n, v];
const slip = (h) => h.getValue("[Channel1]", "slip_enabled");
const writes = (h, key, g = "[Channel1]") => h.sets.filter(([sg, k]) => sg === g && k === key).map(([, , v]) => v);

// I1: Mixxx 2.5.6 forces slip_enabled 1 at every roll press and 0 only when the last roll ends (LoopingControl), and
// 1/0 at the censor's press/release (RateControl). Sliding across Roll pads, or a roll and the censor at once, must
// keep Slip on while any of them is held and give back the deck's own Slip after the last.
for (const before of [0, 1]) {
  test(`I1: two overlapping Roll pads keep Slip on until the last is let go, then give back Slip ${before}`, { skip }, () => {
    const h = loadMapping();
    h.setValue("[Channel1]", "slip_enabled", before);
    h.dispatch(on(5, 7)); // Roll mode
    h.dispatch(on(5, 20));
    h.dispatch(on(5, 21));
    h.dispatch(off(5, 20));
    assert.equal(slip(h), 1, "pad 2 still rolls");
    h.dispatch(off(5, 21));
    assert.equal(slip(h), before);
    assert.deepEqual(h.thrown, []);
  });

  test(`I1: the censor let go during a roll leaves Slip on for the roll, then gives back Slip ${before}`, { skip }, () => {
    const h = loadMapping();
    h.setValue("[Channel1]", "slip_enabled", before);
    h.dispatch(on(5, 7));
    h.dispatch(on(1, 17)); // Shift+Reverse: the censor
    h.dispatch(on(5, 20));
    h.dispatch(off(1, 17));
    assert.equal(slip(h), 1, "the roll still runs");
    assert.equal(h.getValue("[Channel1]", "reverse"), 0);
    h.dispatch(off(5, 20));
    assert.equal(slip(h), before);
    assert.deepEqual(h.thrown, []);
  });

  test(`I1: a roll let go during the censor gives back Slip ${before} only when the censor ends`, { skip }, () => {
    const h = loadMapping();
    h.setValue("[Channel1]", "slip_enabled", before);
    h.dispatch(on(5, 7));
    h.dispatch(on(5, 20));
    h.dispatch(on(1, 17));
    h.dispatch(off(5, 20));
    assert.equal(slip(h), 1, "the censor still runs");
    h.dispatch(off(1, 17));
    assert.equal(slip(h), before);
    assert.equal(h.getValue("[Channel1]", "reverse"), 0);
  });
}

// I2: CC 9 and its CC 41 share one t_us (take 23), so the MSB stores and the LSB applies: one `rate` write per pair,
// no 1/256-of-travel pulse in between. Every census pair has its LSB (0 lone CC 9 or CC 43 in 01, 03, 05, 23, 24,
// 26); a lost one is applied at (MSB << 7) + 64 when the next MSB comes.
const rateAt = (h, v) => (vm.runInContext(`RaneOnePlatter.motorRatioFromFader(${v})`, h.ctx) - 1) / 0.5;

test("I2: a CC 9 + CC 41 pair writes rate once, with the exact value", { skip }, () => {
  const h = loadMapping();
  for (const [msb, lsb] of [[64, 0], [64, 1], [0, 0], [127, 127]]) {
    const from = h.sets.length;
    h.dispatch(cc(1, 9, msb));
    h.dispatch(cc(1, 41, lsb));
    const r = h.sets.slice(from).filter(([, k]) => k === "rate").map(([, , v]) => v);
    assert.equal(r.length, 1, `${msb}/${lsb}: ${r}`);
    assert.ok(Math.abs(r[0] - rateAt(h, (msb << 7) | lsb)) < 1e-12, `${msb}/${lsb}: ${r}`);
  }
});

test("I2: replaying take 23 writes [Channel1],rate once per CC 9/41 pair (4,476)", { skip }, () => {
  const h = loadMapping();
  h.replay(join(CENSUS, "23-pitch-d1.jsonl"));
  assert.equal(writes(h, "rate").length, 4476);
});

test("I2: a CC 9 whose CC 41 never came applies at (MSB << 7) + 64 when the next CC 9 comes", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(1, 9, 64));
  assert.deepEqual(writes(h, "rate"), []);
  h.dispatch(cc(1, 9, 65));
  h.dispatch(cc(1, 41, 5));
  const r = writes(h, "rate");
  assert.equal(r.length, 2, String(r));
  assert.ok(Math.abs(r[0] - rateAt(h, (64 << 7) + 64)) < 1e-12 && Math.abs(r[1] - rateAt(h, (65 << 7) | 5)) < 1e-12, String(r));
});

test("I2: a strip pair with Shift held while playing seeks once", { skip }, () => {
  const h = loadMapping();
  h.setValue("[Channel1]", "play", 1);
  h.dispatch([0x9f, 50, 127]);
  h.dispatch(cc(1, 43, 64));
  h.dispatch(cc(1, 75, 0));
  h.dispatch([0x8f, 50, 0]);
  assert.deepEqual(writes(h, "playposition"), [8192 / 16383]);
});

// I3: the fake accepts any control name; real Mixxx warns on an unknown one. M6-07 ran the dev Mixxx with
// RaneOne.DEBUG on and 8 samplers under --controller-abort-on-warning without an abort; with DEBUG on, init connects
// each (group, key) of debugConnect, so each of those exists in 2.5.6. tests/fixtures/mixxx-2.5.6-connected-keys.txt
// is that set, made by the same init on the fake at M6-07's code (c9df998; the mapping was unchanged since M6-07's
// commit 8c7b29f). Every key the mapping reads or writes must be in it, or be one of the few checked by name in
// Mixxx 2.5.6's source (below). A new key fails here until a dev-Mixxx DEBUG run (M6 plan, Replay check) proves it
// and it is added to the fixture.
const PROVEN = new Set(readFileSync(join(ROOT, "tests/fixtures/mixxx-2.5.6-connected-keys.txt"), "utf8").split("\n").filter(Boolean));
const SOURCE_CHECKED = new Set([
  "[Channel1],rate_dir", "[Channel2],rate_dir", "[Channel1],rateRange", "[Channel2],rateRange", // ratecontrol.cpp
  "[Channel1],loop_enabled", "[Channel2],loop_enabled", // loopingcontrol.cpp
  "[Channel1],playposition", "[Channel2],playposition", // enginebuffer.cpp
  "[App],num_samplers", // mixer/playermanager.cpp
]);

test("I3: every control the mapping connects, reads or writes was connected in M6-07's DEBUG run or is checked in 2.5.6's source", { skip }, () => {
  const h = loadMapping();
  h.setValue("[App]", "num_samplers", 8); // the dev Mixxx's 8 samplers (M6-07): debugConnect skips samplers past it
  vm.runInContext("RaneOne.DEBUG = true; RaneOne.init('debug')", h.ctx);
  const connected = h.connections.map((c) => `${c.group},${c.key}`);
  assert.deepEqual(connected.filter((k) => !PROVEN.has(k)), []);
  h.calls.length = 0;
  for (const take of ["02-census-mixer", "03-census-d1-controls", "04-census-d1-pads", "05-census-d2-controls",
    "06-census-d2-pads", "26-strip", "27-census-d1-pads-shift", "28-census-d2-pads-shift"]) {
    h.replay(join(CENSUS, `${take}.jsonl`));
  }
  // Every pad of every mode, both layers, both decks; Shift+Sync, Shift+Range, the auto loop with a loop on.
  for (const ch of [5, 6]) {
    for (const mode of [0, 13, 7, 11, 12]) {
      h.dispatch(on(ch, mode));
      for (let n = 20; n <= 35; n++) { h.dispatch(on(ch, n)); h.dispatch(off(ch, n)); }
    }
    h.setValue(`[Channel${ch - 4}]`, "loop_enabled", 1);
    h.dispatch(on(ch, 63));
    h.dispatch(off(ch, 63));
  }
  const used = new Set(h.calls.filter(([name]) => ["getValue", "setValue", "getParameter", "setParameter", "softTakeover"].includes(name))
    .map(([, g, k]) => `${g},${k}`));
  const unknown = [...used].filter((k) => !PROVEN.has(k) && !SOURCE_CHECKED.has(k));
  assert.deepEqual(unknown, []);
  assert.ok(used.size > 100, String(used.size));
  assert.deepEqual(h.thrown, []);
});

// Minor M1: D35 mutes a channel at init so the One's unreported faders start silent. A re-init (hot reload, the
// controller re-enabled) must not mute a deck that is playing.
test("M1: init sets volume 0 only on a deck that isn't playing", { skip }, () => {
  const h = loadMapping();
  h.setValue("[Channel1]", "play", 1);
  h.sets.length = 0;
  vm.runInContext("RaneOne.shutdown(); RaneOne.init('again')", h.ctx);
  assert.deepEqual(writes(h, "volume"), []);
  assert.deepEqual(writes(h, "volume", "[Channel2]"), [0]);
});
