// Deck buttons (M6-03): transport, library, pitch bend, Range, Reverse, Slip, pad parameter and loop buttons on
// channels 1/2 and 5/6, with their Shift layers, as the M6 plan's control table and D31/D33 give them. Every
// expectation is on the fake Mixxx (tests/helpers/fake-mixxx.mjs), dispatching through mapping/Rane-One.midi.xml.
//
// These tests need Mixxx 2.5.6's controller scripts from the org.mixxx.Mixxx Flatpak (or RANE_MIXXX_CONTROLLERS);
// when they are missing, each test is skipped with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { controllersDir, loadMapping } from "./helpers/fake-mixxx.mjs";
import { parseCsv } from "../tools/lib/census.mjs";

const { skip } = controllersDir();
const ROOT = new URL("..", import.meta.url).pathname;
const CENSUS = join(ROOT, "captures/2026-10-23-census");
const SHIFT = 0x8f; // note 50 on channel 16: 0x9f press, 0x8f release

// The deck-button rows of the controls CSV: notes on channels 1/2 and 5/6 named "Deck N …", except the pads and the
// pad-mode buttons (M6-05).
const csv = parseCsv(readFileSync(join(ROOT, "reference/rane-one-mk1-controls.csv"), "utf8").split("\n").filter((l) => !l.startsWith("#")).join("\n"));
const ROWS = csv.slice(1).map(([status, channel, number, name, , confidence]) => ({ status, ch: +channel, note: +number, name, confidence }))
  .filter((r) => r.status === "90" && [1, 2, 5, 6].includes(r.ch) && /^Deck \d /.test(r.name) && !/pad mode|pad \d/.test(r.name))
  .map((r) => ({ ...r, deck: r.ch > 4 ? r.ch - 4 : r.ch, id: `${r.ch > 4 ? "p" : "d"}${r.note}` }));

// What a press and release of each row records, by the plan's table (D31, D33). `shift`: the row is a Shift layer,
// so the test holds Shift (the One sends that note only then). `shifted`: a same-note row's record with Shift held.
// `keys`: what a replay must touch for the row (default: the keys of `sets`). `counted`: no Mixxx control, counted.
const pulse = (g, k) => [[g, k, 1], [g, k, 0]];
const EXPECT = {
  d0: { sets: (g) => [[g, "play", 1]], shifted: (g) => [[g, "play", 1]] }, // Shift+Play = Play (D31)
  d1: { sets: (g) => pulse(g, "cue_default") },
  d2: { sets: (g) => [[g, "beatsync", 1]], keys: ["beatsync", "sync_enabled"] }, // tap; hold: below
  d3: { shift: true, sets: (g) => [[g, "sync_enabled", 0]] },
  d5: { shift: true, sets: (g) => pulse(g, "start") },
  d6: { sets: (g) => pulse(g, "LoadSelectedTrack") },
  d7: { sets: () => pulse("[Library]", "MoveFocusBackward") },
  d8: { shift: true, sets: (g) => pulse(g, "LoadSelectedTrack") },
  d11: { sets: (g) => pulse(g, "rate_temp_up"), shifted: (g) => pulse(g, "rate_temp_up_small"), keys: ["rate_temp_up", "rate_temp_up_small"] },
  d12: { sets: (g) => pulse(g, "rate_temp_down"), shifted: (g) => pulse(g, "rate_temp_down_small"), keys: ["rate_temp_down", "rate_temp_down_small"] },
  d13: { shift: true, sets: (g) => [[g, "keylock", 1]] },
  d16: { sets: (g) => [[g, "reverse", 1]] },
  d17: { shift: true, sets: (g) => [...pulse(g, "reverseroll"), [g, "reverse", 0], [g, "slip_enabled", 0]] }, // censor
  d18: { shift: true, sets: () => [["[Skin]", "show_maximized_library", 1]] },
  d43: { sets: () => [], counted: true }, // Range: nothing on the motor, must not touch rateRange (D27)
  p9: { sets: (g) => [[g, "slip_enabled", 1]] },
  p10: { shift: true, sets: () => [], counted: true }, // motor-off mode: stored for M7
  p40: { sets: (g) => pulse(g, "beatjump_backward") },
  p41: { sets: (g) => pulse(g, "beatjump_forward") },
  p42: { shift: true, sets: (g) => [[g, "beatjump_size", 2]] }, // from 4
  p43: { shift: true, sets: (g) => [[g, "beatjump_size", 8]] },
  p52: { sets: (g) => pulse(g, "loop_halve") },
  p53: { sets: (g) => pulse(g, "loop_double") },
  p54: { shift: true, sets: (g) => pulse(g, "loop_in") },
  p55: { shift: true, sets: (g) => pulse(g, "loop_out") },
  p63: { sets: (g) => pulse(g, "beatloop_activate"), keys: ["beatloop_activate", "reloop_toggle"] }, // no loop yet
  p65: { shift: true, sets: (g) => pulse(g, "reloop_toggle") },
};

const group = (deck) => `[Channel${deck}]`;
const fresh = () => {
  const h = loadMapping();
  for (const d of [1, 2]) h.setValue(group(d), "beatjump_size", 4);
  return h;
};
// Presses and releases one note, Shift held around it when asked; returns the sets it recorded.
const press = (h, ch, note, { shift = false } = {}) => {
  if (shift) h.dispatch([0x90 | (SHIFT & 0x0f), 50, 127]);
  const from = h.sets.length;
  h.dispatch([0x90 | (ch - 1), note, 127]);
  h.dispatch([0x80 | (ch - 1), note, 0]);
  const sets = h.sets.slice(from);
  if (shift) h.dispatch([SHIFT, 50, 0]);
  return sets;
};
const fmt = (sets) => JSON.stringify(sets);
const counts = (h) => vm.runInContext("RaneOne.counts", h.ctx);

test("the controls CSV's deck buttons on channels 1/2 and 5/6 are the rows this test expects, on both decks", () => {
  assert.ok(ROWS.length >= 50, String(ROWS.length));
  const ids = new Set(ROWS.map((r) => r.id));
  assert.deepEqual([...ids].filter((id) => !EXPECT[id]), [], "a CSV row with no expectation here");
  assert.deepEqual(Object.keys(EXPECT).filter((id) => !ids.has(id)), [], "an expectation with no CSV row");
  for (const id of ids) assert.deepEqual(ROWS.filter((r) => r.id === id).map((r) => r.deck).sort(), [1, 2], id);
  // A Shift layer's own row says "with Shift"; the same-note rows say "(same note with Shift)".
  for (const r of ROWS) assert.equal(!!EXPECT[r.id].shift, /with Shift/.test(r.name) && !/same note/.test(r.name), `${r.name}: Shift layer`);
});

for (const r of ROWS) {
  const e = EXPECT[r.id];
  const g = group(r.deck);
  test(`ch ${r.ch} note ${r.note} (${r.name}) ${e.shift ? "with Shift held " : ""}records ${fmt(e.sets(g)) || "nothing"}`, { skip }, () => {
    const h = fresh();
    assert.equal(fmt(press(h, r.ch, r.note, { shift: e.shift })), fmt(e.sets(g)));
    assert.equal(h.thrown.length, 0, JSON.stringify(h.thrown[0]));
    assert.deepEqual(h.unhandled, []);
    if (e.counted) {
      const c = counts(h);
      assert.equal(c[`90 ch ${r.ch} ${r.note}`], 1, JSON.stringify(c));
      assert.equal(c[`80 ch ${r.ch} ${r.note}`], 1, JSON.stringify(c));
    }
  });
  if (e.shifted) {
    test(`ch ${r.ch} note ${r.note} (${r.name}) with Shift held records ${fmt(e.shifted(g))}`, { skip }, () => {
      const h = fresh();
      assert.equal(fmt(press(h, r.ch, r.note, { shift: true })), fmt(e.shifted(g)));
      assert.equal(h.thrown.length, 0);
    });
  }
}

test("every deck-button note has a <control> for its note-on (0x9n) and note-off (0x8n), and Shift has both", { skip }, () => {
  const h = loadMapping();
  const have = new Set(h.controls.map((c) => `${c.status},${c.midino}`));
  const want = [...ROWS.flatMap((r) => [0x90, 0x80].map((s) => [s | (r.ch - 1), r.note])), [0x9f, 50], [0x8f, 50]];
  const missing = want.filter(([s, n]) => !have.has(`${s},${n}`)).map(([s, n]) => `0x${s.toString(16)} ${n}`);
  assert.deepEqual(missing, []);
});

test("Shift alone records nothing and sets RaneOne.shifted while held", { skip }, () => {
  const h = fresh();
  h.dispatch([0x9f, 50, 127]);
  assert.equal(vm.runInContext("RaneOne.shifted", h.ctx), true);
  h.dispatch([0x8f, 50, 0]);
  assert.equal(vm.runInContext("RaneOne.shifted", h.ctx), false);
  assert.deepEqual(h.sets, []);
  assert.deepEqual(h.thrown, []);
});

test("a Shift-layer press released on the unshifted note ends that press, not the other layer (take 03 at 117.8 s)", { skip }, () => {
  const h = fresh();
  h.dispatch([0x9f, 50, 127]);
  h.dispatch([0x90, 18, 127]); // Shift+Back
  h.dispatch([0x8f, 50, 0]);
  h.dispatch([0x80, 7, 0]); // released as Back
  h.dispatch([0x80, 7, 0]); // a release with no press is ignored
  assert.equal(fmt(h.sets), fmt([["[Skin]", "show_maximized_library", 1]]));
  h.sets.length = 0;
  h.dispatch([0x9f, 50, 127]);
  h.dispatch([0x91, 17, 127]); // Shift+Reverse on deck 2: reverseroll while held
  h.dispatch([0x8f, 50, 0]);
  h.dispatch([0x81, 16, 0]); // take 05 releases it on note 16
  assert.equal(fmt(h.sets), fmt([...pulse("[Channel2]", "reverseroll"), ["[Channel2]", "reverse", 0], ["[Channel2]", "slip_enabled", 0]]));
});

test("a release with no press records nothing", { skip }, () => {
  const h = fresh();
  for (const n of [1, 2, 6, 11, 16]) h.dispatch([0x80, n, 0]);
  assert.deepEqual(h.sets, []);
});

test("a pitch bend held while Shift goes down is released on the key it pressed", { skip }, () => {
  const h = fresh();
  h.dispatch([0x90, 11, 127]);
  h.dispatch([0x9f, 50, 127]);
  h.dispatch([0x80, 11, 0]);
  h.dispatch([0x8f, 50, 0]);
  assert.equal(fmt(h.sets), fmt(pulse("[Channel1]", "rate_temp_up")));
});

test("Sync held past Components' long-press time turns sync_enabled on; pressed while on, turns it off", { skip }, () => {
  const h = fresh();
  h.dispatch([0x90, 2, 127]);
  h.tick(300);
  h.dispatch([0x80, 2, 0]);
  assert.equal(fmt(h.sets), fmt([["[Channel1]", "beatsync", 1], ["[Channel1]", "sync_enabled", 1]]));
  h.sets.length = 0;
  assert.equal(fmt(press(h, 1, 2)), fmt([["[Channel1]", "sync_enabled", 0]]));
});

test("auto loop reloops when a loop is set; beat jump size halves to 1/32 at least and doubles to 512 at most", { skip }, () => {
  const h = fresh();
  h.setValue("[Channel1]", "loop_enabled", 1);
  assert.equal(fmt(press(h, 5, 63)), fmt(pulse("[Channel1]", "reloop_toggle")));
  h.setValue("[Channel2]", "beatjump_size", 1 / 32);
  assert.equal(fmt(press(h, 6, 42, { shift: true })), fmt([["[Channel2]", "beatjump_size", 1 / 32]]));
  h.setValue("[Channel2]", "beatjump_size", 512);
  assert.equal(fmt(press(h, 6, 43, { shift: true })), fmt([["[Channel2]", "beatjump_size", 512]]));
});

test("Shift+Slip flips the deck's stored motor-off mode (take 25) and changes no Mixxx control", { skip }, () => {
  const h = fresh();
  const motorOff = (d) => vm.runInContext(`RaneOne.deck${d}.motorOff`, h.ctx);
  assert.equal(motorOff(1), false);
  press(h, 5, 10, { shift: true });
  assert.equal(motorOff(1), true);
  assert.equal(motorOff(2), false);
  press(h, 5, 10, { shift: true });
  assert.equal(motorOff(1), false);
  assert.deepEqual(h.sets, []);
});

test("an engine that throws inside a deck handler doesn't reach Mixxx: the guard logs one warning, the next press works", { skip }, () => {
  const h = fresh();
  h.failNext("setValue");
  h.dispatch([0x90, 1, 127]);
  assert.deepEqual(h.thrown, []);
  // Named by the innermost guarded input: the Cue layer of deck 1's layered Cue button.
  assert.deepEqual(h.logs.filter(([l]) => l === "warn").map(([, t]) => t.replace(/ failed: .*/, "")), ["RaneOne: deck1.cue.unshifted.input"]);
  h.dispatch([0x80, 1, 0]);
  h.dispatch([0x90, 1, 127]);
  assert.equal(fmt(h.sets.slice(-2)), fmt([["[Channel1]", "cue_default", 0], ["[Channel1]", "cue_default", 1]]));
});

// Takes 03 and 05 (the deck-control censuses): every deck button the take presses records its control, nothing
// throws, and what is left unhandled is only other features' rows: the pitch fader CC 9/41 and the deck knobs
// (library encoder CC 0/1, strip CC 43/75, Stop Time CC 72) for M6-04, and the pads and pad-mode buttons for M6-05.
const LATER = (u) => (u.status >> 4 === 0xb && u.ch <= 2 && [0, 1, 9, 41, 43, 72, 75].includes(u.number))
  || (u.status >> 4 !== 0xb && (u.ch === 5 || u.ch === 6) && ([0, 7, 11, 12, 13].includes(u.number) || (u.number >= 20 && u.number <= 35)));
for (const take of ["03-census-d1-controls", "05-census-d2-controls"]) {
  test(`replaying ${take} touches every deck button it presses and leaves unhandled only the pitch fader, deck knobs and pads`, { skip }, () => {
    const h = fresh();
    const file = join(CENSUS, `${take}.jsonl`);
    const r = h.replay(file);
    assert.ok(r.sent > 1000, String(r.sent));
    assert.equal(r.thrown.length, 0, JSON.stringify(r.thrown[0]));
    const odd = r.unhandled.filter((u) => !LATER(u));
    assert.equal(odd.length, 0, `unhandled outside M6-04/M6-05: ${JSON.stringify(odd.slice(0, 5))}`);
    const pressed = new Set(readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      .filter((m) => m.type === "on").map((m) => `${m.ch},${m.d1}`));
    const touched = new Set(r.sets.map(([g, k]) => `${g},${k}`));
    const c = counts(h);
    let checked = 0;
    for (const row of ROWS.filter((x) => pressed.has(`${x.ch},${x.note}`))) {
      const e = EXPECT[row.id];
      checked++;
      if (e.counted) { assert.ok(c[`90 ch ${row.ch} ${row.note}`] >= 1, `${row.name}: not counted`); continue; }
      const [g, first] = e.sets(group(row.deck))[0];
      const keys = e.keys ?? [first];
      assert.ok(keys.some((k) => touched.has(`${g},${k}`)), `${row.name}: no set of ${keys.join(" or ")} on ${g}`);
    }
    assert.ok(checked >= 20, `only ${checked} deck rows pressed in ${take}`);
  });
}

// Review (M6-03): Mixxx 2.5.6's RateControl::slotReverseRollActivate sets reverse and slip_enabled to 1 on press
// and to 0 on release, whatever they were, inside the setValue (a direct connection); so after writing reverseroll 0
// the mapping writes back what the deck had before the censor. The fake has no RateControl: the test checks the
// writes and their order.
test("Shift+Reverse (censor) gives back the Slip and Reverse the deck had before it", { skip }, () => {
  const h = fresh();
  h.setValue("[Channel1]", "slip_enabled", 1);
  h.setValue("[Channel1]", "reverse", 1);
  assert.equal(fmt(press(h, 1, 17, { shift: true })), fmt([...pulse("[Channel1]", "reverseroll"),
    ["[Channel1]", "reverse", 1], ["[Channel1]", "slip_enabled", 1]]));
  assert.deepEqual(h.thrown, []);
});

test("shutdown releases what is held, so a hot reload can't leave a pitch bend or censor on", { skip }, () => {
  const h = fresh();
  h.dispatch([0x90, 11, 127]);
  h.dispatch([0x9f, 50, 127]);
  h.dispatch([0x91, 17, 127]);
  h.sets.length = 0;
  h.shutdown();
  const keys = h.sets.map(([g, k, v]) => `${g},${k},${v}`);
  assert.ok(keys.includes("[Channel1],rate_temp_up,0"), keys.join(" "));
  assert.ok(keys.includes("[Channel2],reverseroll,0"), keys.join(" "));
});

test("a Sync tap leaves no timer behind, and a Sync press released on its Shift note (3) ends it", { skip }, () => {
  const h = fresh();
  press(h, 1, 2);
  h.tick(300);
  assert.equal(fmt(h.sets), fmt([["[Channel1]", "beatsync", 1]]));
  assert.equal(h.timers.size, 0);
  h.dispatch([0x90, 2, 127]);
  h.dispatch([0x80, 3, 0]);
  h.tick(300);
  assert.equal(h.timers.size, 0);
  assert.equal(fmt(h.sets.filter(([, k]) => k === "sync_enabled")), "[]");
});

test("a note-off with a non-zero value is a release, for Play too", { skip }, () => {
  const h = fresh();
  h.dispatch([0x90, 0, 127]);
  h.dispatch([0x80, 0, 64]);
  assert.equal(fmt(h.sets), fmt([["[Channel1]", "play", 1]]));
});
