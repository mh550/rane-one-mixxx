// Pitch fader, mixer, front-panel knobs, library encoders, FX depth and beat knobs, strip search and the Stop Time
// and torque stores (M6-04), as the M6 plan's control table and D27/D32/D33/D34 give them. Every expectation is on
// the fake Mixxx (tests/helpers/fake-mixxx.mjs), dispatching through mapping/Rane-One.midi.xml.
//
// These tests need Mixxx 2.5.6's controller scripts from the org.mixxx.Mixxx Flatpak (or RANE_MIXXX_CONTROLLERS);
// when they are missing, each test is skipped with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { controllersDir, loadMapping, readMapping, MAPPING_XML } from "./helpers/fake-mixxx.mjs";
import { parseCsv } from "../tools/lib/census.mjs";

const { skip } = controllersDir();
const ROOT = new URL("..", import.meta.url).pathname;
const CENSUS = join(ROOT, "captures/2026-10-23-census");
const fmt = (x) => JSON.stringify(x);
const cc = (ch, number, value) => [0xb0 | (ch - 1), number, value];

const csv = parseCsv(readFileSync(join(ROOT, "reference/rane-one-mk1-controls.csv"), "utf8").split("\n").filter((l) => !l.startsWith("#")).join("\n"));
const ROWS = csv.slice(1).map(([status, channel, number, name, , confidence]) => ({ status, ch: +channel, number: +number, name, confidence }));

// The plan's Pots: every CC row the controls CSV names a mixer knob or fader, a front-panel knob, the crossfader or
// the FX depth knob, by (channel, CC). The FX depth knob drives `mix` on both effect units (D32).
const POTS = {
  "1,22": [["[Channel1]", "pregain"]],
  "1,23": [["[EqualizerRack1_[Channel1]_Effect1]", "parameter3"]],
  "1,24": [["[EqualizerRack1_[Channel1]_Effect1]", "parameter2"]],
  "1,25": [["[EqualizerRack1_[Channel1]_Effect1]", "parameter1"]],
  "1,26": [["[QuickEffectRack1_[Channel1]]", "super1"]],
  "1,28": [["[Channel1]", "volume"]],
  "2,22": [["[Channel2]", "pregain"]],
  "2,23": [["[EqualizerRack1_[Channel2]_Effect1]", "parameter3"]],
  "2,24": [["[EqualizerRack1_[Channel2]_Effect1]", "parameter2"]],
  "2,25": [["[EqualizerRack1_[Channel2]_Effect1]", "parameter1"]],
  "2,26": [["[QuickEffectRack1_[Channel2]]", "super1"]],
  "2,28": [["[Channel2]", "volume"]],
  "15,35": [["[Master]", "headMix"]],
  "15,36": [["[Master]", "headGain"]],
  "16,4": [["[EffectRack1_EffectUnit1]", "mix"], ["[EffectRack1_EffectUnit2]", "mix"]],
  "16,8": [["[Master]", "crossfader"]],
};
const POT_ROWS = ROWS.filter((r) => r.status === "B0" && /Mixer channel|Front panel knob|Crossfader|FX depth/.test(r.name));

test("the controls CSV's mixer, front-panel, crossfader and FX depth CCs are the Pots this test expects", () => {
  assert.deepEqual(POT_ROWS.map((r) => `${r.ch},${r.number}`).sort(), Object.keys(POTS).sort());
});

for (const r of POT_ROWS) {
  const targets = POTS[`${r.ch},${r.number}`];
  test(`ch ${r.ch} CC ${r.number} (${r.name}) is a soft-takeover Pot on ${targets.map((t) => t.join(",")).join(" and ")}`, { skip }, () => {
    const h = loadMapping();
    assert.deepEqual(h.takeovers.filter(([g, k]) => targets.some((t) => t[0] === g && t[1] === k)), [], "takeover before the first value");
    for (const v of [0, 127, 64]) h.dispatch(cc(r.ch, r.number, v));
    for (const [g, k] of targets) {
      // Components' Pot maps 64 to exactly 0.5 (Component.inValueScale's centre rule).
      assert.equal(fmt(h.params.filter(([pg, pk]) => pg === g && pk === k)), fmt([[g, k, 0], [g, k, 1], [g, k, 0.5]]));
      assert.ok(h.takeovers.some((t) => fmt(t) === fmt([g, k, true])), `no engine.softTakeover(${g}, ${k}, true)`);
    }
    assert.deepEqual(h.unhandled, []);
    assert.deepEqual(h.thrown, []);
  });
}

// Pitch fader (D27): CC 9 is the MSB and CC 41 the LSB of one 14-bit value, CC 9 first (take 23). Direction: with
// Mixxx's rate_dir 1, value 16383 (the motor's 1.5×, the fast end) is rate +1, 8192 (1×) is 0 and 0 (0.5×) is −1,
// at the rateRange 0.5 init sets; rate = rate_dir × (motorRatioFromFader(v) − 1) / rateRange.
const rates = (h, g = "[Channel1]") => h.sets.filter(([sg, k]) => sg === g && k === "rate").map(([, , v]) => v);
const pair = (h, ch, v) => { h.dispatch(cc(ch, 9, v >> 7)); h.dispatch(cc(ch, 41, v & 127)); };

test("take 23 reaches the pitch fader's bottom (0), centre (8192) and top (16383) as CC 9 then CC 41 pairs", () => {
  const msgs = readFileSync(join(CENSUS, "23-pitch-d1.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.type === "cc");
  const seen = new Set();
  for (let i = 1; i < msgs.length; i++) if (msgs[i].d1 === 41 && msgs[i - 1].d1 === 9) seen.add(msgs[i - 1].d2 * 128 + msgs[i].d2);
  for (const v of [0, 8192, 16383]) assert.ok(seen.has(v), String(v));
});

// The One reports its faders only in the power-on dump (01: CC 28 = 0 on both channels), not when a port opens
// (D27), so Mixxx's channel faders start at 0 (D35) and the first CC 28 applies at once (no takeover yet).
test("init sets both channel faders' volume to 0 (D35), and the first CC 28 applies", { skip }, () => {
  const h = loadMapping();
  for (const [ch, g] of [[1, "[Channel1]"], [2, "[Channel2]"]]) {
    assert.ok(h.sets.some((s) => fmt(s) === fmt([g, "volume", 0])), g);
    h.dispatch(cc(ch, 28, 127));
    assert.equal(fmt(h.params.filter(([pg, k]) => pg === g && k === "volume")), fmt([[g, "volume", 1]]));
  }
});

test("a mixer or FX container that fails to build leaves the decks built and every deck input guarded", { skip }, () => {
  const h = loadMapping();
  vm.runInContext("RaneOne.Mixer = function() { throw new Error('mixer broken'); }; RaneOne.init('again', false);", h.ctx);
  assert.equal(vm.runInContext("RaneOne.deck1.cue.unshifted.input.guarded === true && RaneOne.deck2.pitch.inputMSB.guarded === true", h.ctx), true);
  assert.equal(vm.runInContext("typeof RaneOne.fx.beat.input.guarded", h.ctx), "boolean", "fx still built after the mixer failed");
});

test("init sets rateRange 0.5 on both decks and leaves rate alone until the fader moves (D27)", { skip }, () => {
  const h = loadMapping();
  for (const g of ["[Channel1]", "[Channel2]"]) {
    assert.ok(h.sets.some((s) => fmt(s) === fmt([g, "rateRange", 0.5])), g);
    assert.deepEqual(rates(h, g), []);
  }
});

for (const [v, want] of [[0, -1], [8192, 0], [16383, 1]]) {
  test(`pitch fader at ${v} sets [Channel1],rate ${want} and [Channel2],rate ${want} (rate_dir 1), ${-want} with rate_dir −1`, { skip }, () => {
    const h = loadMapping();
    pair(h, 1, v);
    pair(h, 2, v);
    assert.equal(rates(h, "[Channel1]").at(-1), want);
    assert.equal(rates(h, "[Channel2]").at(-1), want);
    h.setValue("[Channel1]", "rate_dir", -1);
    pair(h, 1, v);
    assert.equal(rates(h).at(-1), -want || 0);
    assert.equal(h.takeovers.filter(([, k]) => k === "rate").length, 0, "the pitch fader has no soft takeover (D27)");
    assert.deepEqual(h.thrown, []);
  });
}

// The rate the fader's motor ratio gives at value v, rateRange 0.5 and rate_dir 1.
const rateAt = (h, v) => (vm.runInContext(`RaneOnePlatter.motorRatioFromFader(${v})`, h.ctx) - 1) / 0.5;

// The MSB stores and its LSB applies, one write per pair (review M6-09 I2, tests/m6-review.test.mjs); an MSB whose
// LSB was lost applies at (MSB << 7) + 64, within 64 steps (1/256 of the travel), when the next MSB comes.
test("a CC 9 alone writes nothing until its CC 41, which applies exactly; a lost CC 41 costs 64 steps at the next CC 9", { skip }, () => {
  const h = loadMapping();
  for (const v of [0, 5000, 8192, 12345, 16383]) {
    const from = rates(h).length;
    h.dispatch(cc(1, 9, v >> 7));
    assert.equal(rates(h).length, from, `${v}: the MSB alone writes nothing`);
    h.dispatch(cc(1, 41, v & 127));
    assert.ok(Math.abs(rates(h).at(-1) - rateAt(h, v)) < 1e-12, `${v}: full ${rates(h).at(-1)}`);
    h.dispatch(cc(1, 9, v >> 7));
    h.dispatch(cc(1, 9, v >> 7));
    assert.ok(Math.abs(rates(h).at(-1) - rateAt(h, ((v >> 7) << 7) + 64)) < 1e-12, `${v}: lost LSB ${rates(h).at(-1)}`);
    h.dispatch(cc(1, 41, v & 127));
  }
});

// In an MSB-first stream a CC 41 with no CC 9 seen yet is the tail of a pair whose MSB came before the port opened:
// paired with the next MSB it would apply a value up to 127 steps off, so it is dropped (review M6-04).
test("a CC 41 before any CC 9 is ignored; the next pair applies exactly", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(1, 41, 0));
  assert.deepEqual(rates(h), []);
  h.dispatch(cc(1, 9, 127));
  h.dispatch(cc(1, 41, 127));
  assert.equal(fmt(rates(h)), fmt([1]));
});

test("the pitch fader follows the live rateRange, clamps to ±1, and logs once when rateRange is under 0.5", { skip }, () => {
  const h = loadMapping();
  h.setValue("[Channel1]", "rateRange", 1);
  pair(h, 1, 16383);
  assert.equal(rates(h).at(-1), 0.5);
  h.setValue("[Channel1]", "rateRange", 0.25);
  pair(h, 1, 16383);
  assert.equal(rates(h).at(-1), 1);
  pair(h, 1, 0);
  assert.equal(rates(h).at(-1), -1);
  assert.equal(h.logs.filter(([l, t]) => l === "warn" && /rateRange/.test(t)).length, 1, fmt(h.logs));
  h.setValue("[Channel1]", "rateRange", 0);
  const n = rates(h).length;
  pair(h, 1, 16383);
  assert.equal(rates(h).length, n, "no rate from a rateRange of 0");
  assert.deepEqual(h.thrown, []);
});

test("replaying take 23 sweeps [Channel1],rate to −1 and +1 and ends on the take's last fader value", { skip }, () => {
  const h = loadMapping();
  const r = h.replay(join(CENSUS, "23-pitch-d1.jsonl"));
  const rs = rates(h);
  assert.equal(Math.min(...rs), -1);
  assert.equal(Math.max(...rs), 1);
  const msgs = readFileSync(join(CENSUS, "23-pitch-d1.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const msb = msgs.findLast((m) => m.type === "cc" && m.ch === 1 && m.d1 === 9).d2;
  const lsb = msgs.findLast((m) => m.type === "cc" && m.ch === 1 && m.d1 === 41).d2;
  const ratio = vm.runInContext(`RaneOnePlatter.motorRatioFromFader(${msb * 128 + lsb})`, h.ctx);
  assert.ok(Math.abs(rs.at(-1) - (ratio - 1) / 0.5) < 1e-12);
  assert.equal(r.thrown.length, 0, fmt(r.thrown[0]));
  // The platter (CC 6 and the pitch bend) goes to its M7 placeholder (M6-06): nothing is unhandled.
  assert.equal(r.unhandled.length, 0, fmt(r.unhandled.slice(0, 3)));
});

// Library encoders (D33): CC 0 on ch 1/2 moves [Library],MoveVertical by value − 64; with Shift (CC 1) by 10×.
test("the library encoders move [Library],MoveVertical by ±1 per tick, ±10 with Shift (CC 1), on both decks", { skip }, () => {
  const h = loadMapping();
  for (const ch of [1, 2]) for (const n of [0, 1]) for (const v of [65, 63]) h.dispatch(cc(ch, n, v));
  const moves = h.sets.filter(([g, k]) => g === "[Library]" && k === "MoveVertical").map(([, , v]) => v);
  assert.equal(fmt(moves), fmt([1, -1, 10, -10, 1, -1, 10, -10]));
  assert.deepEqual(h.unhandled, []);
});

// FX beat knob (D32): CC 3 ch 16 steps super1 of both units by ±1/32 per message, clamped to 0–1.
test("the FX beat knob steps super1 of both effect units by ±1/32 per tick, clamped to 0..1", { skip }, () => {
  const h = loadMapping();
  const units = ["[EffectRack1_EffectUnit1]", "[EffectRack1_EffectUnit2]"];
  for (const u of units) h.setValue(u, "super1", 0.5);
  h.dispatch(cc(16, 3, 65));
  for (const u of units) assert.equal(h.getValue(u, "super1"), 0.5 + 1 / 32);
  h.dispatch(cc(16, 3, 63));
  h.dispatch(cc(16, 3, 63));
  for (const u of units) assert.equal(h.getValue(u, "super1"), 0.5 - 1 / 32);
  for (let i = 0; i < 40; i++) h.dispatch(cc(16, 3, 65));
  for (const u of units) assert.equal(h.getValue(u, "super1"), 1);
  for (let i = 0; i < 40; i++) h.dispatch(cc(16, 3, 63));
  for (const u of units) assert.equal(h.getValue(u, "super1"), 0);
  assert.deepEqual(h.thrown, []);
});

// Headphone cue buttons (note 27 ch 1/2) report the One's state (census analysis § Census): set, not toggled.
test("the headphone cue buttons set [ChannelN],pfl to the reported state (127 → 1, 0 or a note-off → 0)", { skip }, () => {
  const h = loadMapping();
  h.dispatch([0x90, 27, 127]);
  h.dispatch([0x90, 27, 127]);
  h.dispatch([0x81, 27, 0]);
  h.dispatch([0x80, 27, 0]);
  h.dispatch([0x91, 27, 127]);
  h.dispatch([0x91, 27, 0]);
  assert.equal(fmt(h.sets.filter(([, k]) => k === "pfl")), fmt([["[Channel1]", "pfl", 1], ["[Channel1]", "pfl", 1],
    ["[Channel2]", "pfl", 0], ["[Channel1]", "pfl", 0], ["[Channel2]", "pfl", 1], ["[Channel2]", "pfl", 0]]));
});

// Strip search (D34): CC 43 MSB, CC 75 LSB (take 26), by the pitch fader's MSB-first rule, into playposition =
// v / 16383, only while the deck is stopped or Shift is held.
test("the strip sets playposition v / 16383 while the deck is stopped or Shift is held, and not while it plays", { skip }, () => {
  const h = loadMapping();
  const pos = (g) => h.sets.filter(([sg, k]) => sg === g && k === "playposition").map(([, , v]) => v);
  h.dispatch(cc(1, 43, 64));
  h.dispatch(cc(1, 75, 0));
  assert.equal(pos("[Channel1]").at(-1), 8192 / 16383);
  h.setValue("[Channel2]", "play", 1);
  h.dispatch(cc(2, 43, 127));
  h.dispatch(cc(2, 75, 127));
  assert.deepEqual(pos("[Channel2]"), []);
  h.dispatch([0x9f, 50, 127]);
  h.dispatch(cc(2, 43, 0));
  h.dispatch(cc(2, 75, 0));
  h.dispatch([0x8f, 50, 0]);
  assert.equal(pos("[Channel2]").at(-1), 0);
  assert.deepEqual(h.thrown, []);
});

test("replaying take 26 moves both decks' playposition from near the start to near the end", { skip }, () => {
  const h = loadMapping();
  const r = h.replay(join(CENSUS, "26-strip.jsonl"));
  for (const g of ["[Channel1]", "[Channel2]"]) {
    const p = h.sets.filter(([sg, k]) => sg === g && k === "playposition").map(([, , v]) => v);
    assert.ok(p.length > 1000, `${g}: ${p.length}`);
    assert.ok(Math.min(...p) < 0.05 && Math.max(...p) > 0.95, `${g}: ${Math.min(...p)}..${Math.max(...p)}`);
  }
  assert.equal(r.thrown.length, 0);
});

// Stores (M7's inputs; no Mixxx control): Stop Time (CC 72 ch 1/2) and the torque switch (CC 96 ch 15).
test("Stop Time and the torque switch are stored for M7 and counted, and change no Mixxx control", { skip }, () => {
  const h = loadMapping();
  const before = h.sets.length;
  h.dispatch(cc(1, 72, 10));
  h.dispatch(cc(2, 72, 99));
  h.dispatch(cc(15, 96, 127));
  assert.equal(h.sets.length, before);
  assert.deepEqual(h.params, []);
  assert.equal(vm.runInContext("RaneOne.deck1.stopTime", h.ctx), 10);
  assert.equal(vm.runInContext("RaneOne.deck2.stopTime", h.ctx), 99);
  assert.equal(vm.runInContext("RaneOne.mixer.torque", h.ctx), 127);
  const c = vm.runInContext("RaneOne.counts", h.ctx);
  assert.equal(fmt([c["B0 ch 1 72"], c["B0 ch 2 72"], c["B0 ch 15 96"]]), fmt([1, 1, 1]), "counted once each");
});

// Take 02 (the mixer census): every mixer row it moves records, each Pot sweeps its parameter from 0 to 1, and
// nothing is unhandled (the FX paddles, FX1–6 state and Tap are M6-06's, tests/mapping-fx.test.mjs).
test("replaying take 02 touches every mixer row and sweeps each Pot to 0 and to 1", { skip }, () => {
  const h = loadMapping();
  const r = h.replay(join(CENSUS, "02-census-mixer.jsonl"));
  assert.ok(r.sent > 4000, String(r.sent));
  assert.equal(r.thrown.length, 0, fmt(r.thrown[0]));
  assert.equal(r.unhandled.length, 0, fmt(r.unhandled.slice(0, 3)));
  for (const targets of Object.values(POTS)) {
    for (const [g, k] of targets) {
      const v = h.params.filter(([pg, pk]) => pg === g && pk === k).map(([, , x]) => x);
      assert.ok(v.length > 10, `${g},${k}: ${v.length} sets`);
      assert.equal(fmt([Math.min(...v), Math.max(...v)]), fmt([0, 1]), `${g},${k}`);
      assert.ok(h.takeovers.some((t) => fmt(t) === fmt([g, k, true])), `${g},${k}: no soft takeover`);
    }
  }
  for (const g of ["[Channel1]", "[Channel2]"]) assert.ok(h.sets.some(([sg, k]) => sg === g && k === "pfl"), `${g},pfl`);
  for (const u of ["[EffectRack1_EffectUnit1]", "[EffectRack1_EffectUnit2]"]) assert.ok(h.sets.some(([g, k]) => g === u && k === "super1"), `${u},super1`);
});

test("the XML binds both bytes of each 14-bit pair, every Pot and every encoder, and has no duplicate (status, channel, number)", () => {
  const { controls } = readMapping(MAPPING_XML);
  const keys = new Map();
  for (const c of controls) keys.set(`${c.status},${c.midino}`, [...(keys.get(`${c.status},${c.midino}`) ?? []), c.key]);
  const dup = [...keys].filter(([, k]) => k.length > 1);
  assert.equal(dup.length, 0, fmt(dup.slice(0, 3)));
  const need = [...Object.keys(POTS).map((k) => k.split(",").map(Number)), ...[1, 2].flatMap((ch) => [0, 1, 9, 41, 43, 72, 75].map((n) => [ch, n])), [16, 3], [15, 96]];
  const missing = need.filter(([ch, n]) => !keys.has(`${0xb0 | (ch - 1)},${n}`));
  assert.deepEqual(missing, []);
  for (const ch of [1, 2]) {
    assert.equal(keys.get(`${0xb0 | (ch - 1)},9`)[0], `RaneOne.deck${ch}.pitch.inputMSB`);
    assert.equal(keys.get(`${0xb0 | (ch - 1)},41`)[0], `RaneOne.deck${ch}.pitch.inputLSB`);
  }
});
