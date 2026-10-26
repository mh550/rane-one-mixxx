// Pads and pad modes (M6-05): the five mode notes on channels 5/6 (0, 13, 7, 11, 12; the same note with Shift) pick
// what the eight pads do, per deck, Hot Cue at init (D30 *default*, the M6 plan's § Control table). Pad i is note
// 19 + i, and 27 + i with Shift held (the One applies Shift itself: takes 27 and 28). Every expectation is on the
// fake Mixxx (tests/helpers/fake-mixxx.mjs), dispatching through mapping/Rane-One.midi.xml.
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
const SHIFT_ON = [0x9f, 50, 127];
const SHIFT_OFF = [0x8f, 50, 0];

// D30, written out by hand so the test doesn't share the mapping's arithmetic: [group, key] for pad i (1–8).
const ROLL = ["0.0625", "0.125", "0.25", "0.5", "1", "2", "4", "8"];
const JUMP = [1, 2, 4, 8, 1, 2, 4, 8];
const way = (i) => (i <= 4 ? "backward" : "forward");
const MODES = {
  0: { name: "Hot Cue", pad: (g, i) => [g, `hotcue_${i}_activate`], shift: (g, i) => [g, `hotcue_${i}_clear`] },
  13: { name: "Saved Loop", pad: (g, i) => [g, `hotcue_${i + 8}_activate`], shift: (g, i) => [g, `hotcue_${i + 8}_clear`] },
  7: { name: "Roll", pad: (g, i) => [g, `beatlooproll_${ROLL[i - 1]}_activate`], shift: (g, i) => [g, `beatloop_${ROLL[i - 1]}_toggle`] },
  11: { name: "Sampler", pad: (g, i) => [`[Sampler${i}]`, "cue_gotoandplay"], shift: (g, i) => [`[Sampler${i}]`, "cue_gotoandstop"] },
  12: { name: "Beat Jump", pad: (g, i) => [g, `beatjump_${JUMP[i - 1]}_${way(i)}`], shift: (g, i) => [g, `beatjump_${JUMP[i - 1] * 4}_${way(i)}`] },
};

const fmt = (sets) => JSON.stringify(sets);
const pulse = ([g, k]) => [[g, k, 1], [g, k, 0]];
const fresh = () => {
  const h = loadMapping();
  h.setValue("[App]", "num_samplers", 16);
  h.sets.length = 0; // init's rateRange (D27) and volume (D35) writes are tested in mapping-mixer.test.mjs
  return h;
};
// Presses and releases one note on channel ch, Shift held around it when asked; returns the sets it recorded.
const press = (h, ch, note, { shift = false } = {}) => {
  if (shift) h.dispatch(SHIFT_ON);
  const from = h.sets.length;
  h.dispatch([0x90 | (ch - 1), note, 127]);
  h.dispatch([0x80 | (ch - 1), note, 0]);
  const sets = h.sets.slice(from);
  if (shift) h.dispatch(SHIFT_OFF);
  return sets;
};
const counts = (h) => vm.runInContext("RaneOne.counts", h.ctx);

for (const deck of [1, 2]) {
  const ch = deck + 4;
  const g = `[Channel${deck}]`;
  for (const [mode, m] of Object.entries(MODES)) {
    test(`deck ${deck}: mode note ${mode} (${m.name}), then pads 1–8 (notes 20–27) and with Shift (notes 28–35)`, { skip }, () => {
      const h = fresh();
      assert.equal(fmt(press(h, ch, +mode)), "[]", "a mode note sets no Mixxx control");
      for (let i = 1; i <= 8; i++) {
        const slip = +mode === 7 ? [[g, "slip_enabled", 0]] : []; // a roll gives back the Slip before it (review, below)
        assert.equal(fmt(press(h, ch, 19 + i)), fmt([...pulse(m.pad(g, i)), ...slip]), `pad ${i}`);
        assert.equal(fmt(press(h, ch, 27 + i, { shift: true })), fmt(pulse(m.shift(g, i))), `Shift+pad ${i}`);
      }
      assert.deepEqual(h.thrown, []);
      assert.deepEqual(h.unhandled, []);
    });
  }
}

test("Hot Cue is the mode at init, on both decks", { skip }, () => {
  const h = fresh();
  assert.equal(fmt(press(h, 5, 22)), fmt(pulse(["[Channel1]", "hotcue_3_activate"])));
  assert.equal(fmt(press(h, 6, 35, { shift: true })), fmt(pulse(["[Channel2]", "hotcue_8_clear"])));
});

test("pad mode is per deck: Roll on deck 1 leaves deck 2 in Hot Cue", { skip }, () => {
  const h = fresh();
  press(h, 5, 7);
  assert.equal(fmt(press(h, 5, 20)), fmt([...pulse(["[Channel1]", "beatlooproll_0.0625_activate"]), ["[Channel1]", "slip_enabled", 0]]));
  assert.equal(fmt(press(h, 6, 20)), fmt(pulse(["[Channel2]", "hotcue_1_activate"])));
});

test("a mode note pressed with Shift held selects the same mode (take 04 presses them so)", { skip }, () => {
  const h = fresh();
  press(h, 6, 12, { shift: true });
  assert.equal(fmt(press(h, 6, 25)), fmt(pulse(["[Channel2]", "beatjump_2_forward"])));
  press(h, 6, 0, { shift: true });
  assert.equal(fmt(press(h, 6, 25)), fmt(pulse(["[Channel2]", "hotcue_6_activate"])));
});

test("a held pad is released on what it pressed, even after a mode change", { skip }, () => {
  const h = fresh();
  press(h, 5, 7);
  h.dispatch([0x94, 24, 127]); // roll 1 beat, held
  press(h, 5, 0);
  h.dispatch([0x84, 24, 0]);
  assert.equal(fmt(h.sets), fmt([...pulse(["[Channel1]", "beatlooproll_1_activate"]), ["[Channel1]", "slip_enabled", 0]]));
});

test("a Shift+pad press released on the plain note (Shift let go first) ends that press; a lone release does nothing", { skip }, () => {
  const h = fresh();
  press(h, 5, 7);
  h.dispatch(SHIFT_ON);
  h.dispatch([0x94, 29, 127]); // Shift+pad 2: beatloop_0.125_toggle
  h.dispatch(SHIFT_OFF);
  h.dispatch([0x84, 21, 0]);
  h.dispatch([0x84, 21, 0]);
  h.dispatch([0x84, 30, 0]);
  assert.equal(fmt(h.sets), fmt(pulse(["[Channel1]", "beatloop_0.125_toggle"])));
});

test("a second pad note while one is held releases the first before pressing the second", { skip }, () => {
  const h = fresh();
  h.dispatch([0x95, 21, 127]);
  h.dispatch([0x95, 29, 127]); // the same pad's Shift note before any release (not seen in a take)
  h.dispatch([0x85, 29, 0]);
  assert.equal(fmt(h.sets), fmt([...pulse(["[Channel2]", "hotcue_2_activate"]), ...pulse(["[Channel2]", "hotcue_2_clear"])]));
});

test("a sampler pad past [App],num_samplers is a counted no-op, not a set", { skip }, () => {
  const h = fresh();
  h.setValue("[App]", "num_samplers", 4);
  press(h, 5, 11);
  assert.equal(fmt(press(h, 5, 23)), fmt(pulse(["[Sampler4]", "cue_gotoandplay"])));
  assert.equal(fmt(press(h, 5, 24)), "[]");
  assert.equal(fmt(press(h, 5, 32, { shift: true })), "[]");
  const c = counts(h);
  assert.equal(c["90 ch 5 24"], 1, JSON.stringify(c));
  assert.equal(c["90 ch 5 32"], 1, JSON.stringify(c));
  assert.deepEqual(h.thrown, []);
});

test("shutdown releases a held pad, so a hot reload can't leave a roll on", { skip }, () => {
  const h = fresh();
  press(h, 6, 7);
  h.dispatch([0x95, 27, 127]);
  h.sets.length = 0;
  h.shutdown();
  assert.equal(fmt(h.sets), fmt([["[Channel2]", "beatlooproll_8_activate", 0], ["[Channel2]", "slip_enabled", 0]]));
});

test("an engine that throws inside a pad handler doesn't reach Mixxx, and the next press works", { skip }, () => {
  const h = fresh();
  h.failNext("setValue");
  h.dispatch([0x94, 20, 127]);
  assert.deepEqual(h.thrown, []);
  assert.deepEqual(h.logs.filter(([l]) => l === "warn").map(([, t]) => t.replace(/ failed: .*/, "")), ["RaneOne: deck1.pads.pad1.input"]);
  h.dispatch([0x84, 20, 0]);
  assert.equal(fmt(press(h, 5, 20)), fmt(pulse(["[Channel1]", "hotcue_1_activate"])));
});

test("every pad and mode note has a <control> for its note-on and note-off, keyed by pad (one input per pad)", { skip }, () => {
  const h = loadMapping();
  const byNote = new Map(h.controls.map((c) => [`${c.status},${c.midino}`, c.key]));
  const missing = [];
  for (const deck of [1, 2]) {
    for (const s of [0x90, 0x80].map((x) => x | (deck + 3))) {
      for (const n of [0, 7, 11, 12, 13]) if (byNote.get(`${s},${n}`) !== `RaneOne.deck${deck}.padMode.input`) missing.push(`0x${s.toString(16)} ${n}`);
      for (let i = 1; i <= 8; i++) {
        for (const n of [19 + i, 27 + i]) if (byNote.get(`${s},${n}`) !== `RaneOne.deck${deck}.pads.pad${i}.input`) missing.push(`0x${s.toString(16)} ${n}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

// Takes 04/06 (pads in each mode, mode notes with and without Shift) and 27/28 (Shift+pads in each mode): nothing
// throws, nothing on channels 5/6 is unhandled, and every pad press records a set (Sampler included: 16 samplers).
for (const take of ["04-census-d1-pads", "06-census-d2-pads", "27-census-d1-pads-shift", "28-census-d2-pads-shift"]) {
  test(`replaying ${take} handles every pad and mode note without a thrown handler`, { skip }, () => {
    const h = fresh();
    const file = join(CENSUS, `${take}.jsonl`);
    const r = h.replay(file);
    assert.ok(r.sent >= 80, String(r.sent));
    const padPresses = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      .filter((m) => m.type === "on" && (m.ch === 5 || m.ch === 6) && m.d1 >= 20 && m.d1 <= 35).length;
    assert.equal(r.thrown.length, 0, JSON.stringify(r.thrown[0]));
    assert.deepEqual(r.unhandled.filter((u) => u.ch === 5 || u.ch === 6).slice(0, 5), []);
    const pads = r.sets.filter(([, k]) => k !== "slip_enabled"); // a roll's Slip write-back
    const presses = pads.filter(([, , v]) => v === 1).length;
    const releases = pads.filter(([, , v]) => v === 0).length;
    assert.equal(presses, releases, "every press released");
    assert.ok(padPresses >= 32, String(padPresses));
    assert.equal(presses, padPresses, "one set per pad press");
  });
}

// Review (M6-05): Mixxx 2.5.6's LoopingControl sets slip_enabled 1 when a roll starts and 0 when the last roll ends,
// whatever it was, so after the roll's 0 the pad writes back the Slip the deck had before (as Shift+Reverse does).
// The fake has no LoopingControl: the test checks the writes and their order.
test("a Roll pad gives back the Slip the deck had before it", { skip }, () => {
  const h = fresh();
  press(h, 5, 7);
  h.setValue("[Channel1]", "slip_enabled", 1);
  assert.equal(fmt(press(h, 5, 21)), fmt([...pulse(["[Channel1]", "beatlooproll_0.125_activate"]), ["[Channel1]", "slip_enabled", 1]]));
  h.setValue("[Channel1]", "slip_enabled", 0);
  assert.equal(fmt(press(h, 5, 21)), fmt([...pulse(["[Channel1]", "beatlooproll_0.125_activate"]), ["[Channel1]", "slip_enabled", 0]]));
  assert.equal(fmt(press(h, 5, 29, { shift: true })), fmt(pulse(["[Channel1]", "beatloop_0.125_toggle"])), "a beatloop doesn't touch Slip");
});
