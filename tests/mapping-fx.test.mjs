// The FX section (D32: paddles, FX1–6 state, depth with its paddle-zero rule, Tap), the platter placeholders M7
// replaces, the debug log (RaneOne.DEBUG) and the census replay that leaves nothing unhandled (M6-06). Every
// expectation is on the fake Mixxx (tests/helpers/fake-mixxx.mjs), dispatching through mapping/Rane-One.midi.xml.
//
// These tests need Mixxx 2.5.6's controller scripts from the org.mixxx.Mixxx Flatpak (or RANE_MIXXX_CONTROLLERS);
// when they are missing, each test is skipped with the reason. The XML-only tests run either way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { controllersDir, loadMapping, MAPPING_XML, MAPPING_DIR } from "./helpers/fake-mixxx.mjs";
import { parseCsv } from "../tools/lib/census.mjs";

const { skip } = controllersDir();
const ROOT = new URL("..", import.meta.url).pathname;
const CENSUS = join(ROOT, "captures/2026-10-23-census");
const fmt = (x) => JSON.stringify(x);
const on = (ch, n, v = 127) => [0x90 | (ch - 1), n, v];
const off = (ch, n) => [0x80 | (ch - 1), n, 0];
const cc = (ch, n, v) => [0xb0 | (ch - 1), n, v];
const UNIT = (n) => `[EffectRack1_EffectUnit${n}]`;
const ENABLE = (n) => [UNIT(n), `group_[Channel${n}]_enable`];
const setsOf = (h, [g, k]) => h.sets.filter(([sg, sk]) => sg === g && sk === k).map(([, , v]) => v);
const mixOf = (h, n) => h.params.filter(([g, k]) => g === UNIT(n) && k === "mix").map(([, , v]) => v);
const counts = (h) => vm.runInContext("RaneOne.counts", h.ctx);
// What Components' Pot sets for a 7-bit value (its inValueScale, centre rule included).
const pot = (h, v) => vm.runInContext(`components.Pot.prototype.inValueScale(${v})`, h.ctx);
// The FX state burst the One sends with each paddle change (02 at 38.47 s): ch 9 notes 0–2, ch 10 notes 3–5, value 0.
const BURST = [on(9, 0, 0), on(9, 1, 0), on(9, 2, 0), on(10, 3, 0), on(10, 4, 0), on(10, 5, 0)];

const csv = parseCsv(readFileSync(join(ROOT, "reference/rane-one-mk1-controls.csv"), "utf8").split("\n").filter((l) => !l.startsWith("#")).join("\n"));
const ROWS = csv.slice(1).map(([status, channel, number, name, , confidence]) => ({ status, ch: +channel, number: number === "" ? null : +number, name, confidence }));

// Paddles (D32): note 16 on ch 9 (deck 1) and ch 10 (deck 2) report the paddle's state, so the unit's enable for
// that deck is set to it, never toggled; the controls CSV names them, and the FX1–6 rows are notes 0–2 and 3–5.
test("the controls CSV has the paddles on note 16 of ch 9/10 and the FX1–6 state rows on notes 0–2 and 3–5", () => {
  const fx = ROWS.filter((r) => r.ch === 9 || r.ch === 10).map((r) => `${r.ch}:${r.number}:${/^FX paddle/.test(r.name) ? "paddle" : "state"}`);
  assert.equal(fx.join(" "), "9:0:state 9:1:state 9:2:state 9:16:paddle 10:3:state 10:4:state 10:5:state 10:16:paddle");
});

for (const n of [1, 2]) {
  const ch = 8 + n;
  test(`deck ${n}'s paddle (note 16 ch ${ch}) sets ${ENABLE(n).join(",")} to its state, on and off, and nothing else`, { skip }, () => {
    const h = loadMapping();
    h.sets.length = 0;
    for (const m of [on(ch, 16), on(ch, 16, 0), on(ch, 16), off(ch, 16)]) h.dispatch(m);
    assert.equal(fmt(setsOf(h, ENABLE(n))), fmt([1, 0, 1, 0]));
    assert.equal(h.sets.length, 4, fmt(h.sets.slice(0, 6)));
    assert.deepEqual(h.unhandled, []);
    assert.deepEqual(h.thrown, []);
  });

  test(`deck ${n}'s paddle locked up stays enabled: the FX burst and time change nothing`, { skip }, () => {
    const h = loadMapping();
    h.dispatch(on(ch, 16));
    for (const m of BURST) h.dispatch(m);
    h.tick(2000);
    h.dispatch(on(ch, 16)); // the state reported again (a power-on dump)
    assert.equal(fmt(setsOf(h, ENABLE(n))), fmt([1, 1]));
    assert.equal(h.getValue(...ENABLE(n)), 1);
    assert.equal(fmt(setsOf(h, ENABLE(3 - n))), fmt([]), "the other deck's unit");
  });
}

test("the FX1–6 state rows (ch 9 notes 0–2, ch 10 notes 3–5) are counted no-ops, note-on and note-off", { skip }, () => {
  const h = loadMapping();
  h.sets.length = 0;
  h.params.length = 0;
  for (const m of BURST) h.dispatch(m);
  for (const [ch, n] of [[9, 0], [9, 1], [9, 2], [10, 3], [10, 4], [10, 5]]) h.dispatch(off(ch, n));
  assert.equal(fmt([h.sets, h.params, h.unhandled, h.thrown]), fmt([[], [], [], []]));
  const c = counts(h);
  assert.equal(fmt(["90 ch 9 0", "90 ch 10 5", "80 ch 9 1", "80 ch 10 3"].map((k) => c[k])), fmt([1, 1, 1, 1]));
});

// Depth and beat (D32, built in M6-04; tests/mapping-mixer.test.mjs has the sweeps): the depth knob is a
// soft-takeover Pot on `mix` of both units, the beat knob steps `super1` of both by ±1/32 per tick.
test("the depth knob is a soft-takeover Pot on both units' mix; the beat knob steps both units' super1", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 64));
  for (const n of [1, 2]) {
    assert.equal(fmt(mixOf(h, n)), fmt([0.5]));
    assert.ok(h.takeovers.some((t) => fmt(t) === fmt([UNIT(n), "mix", true])), `unit ${n}: no soft takeover`);
  }
  h.setValue(UNIT(1), "super1", 0.5);
  h.setValue(UNIT(2), "super1", 0.5);
  h.dispatch(cc(16, 3, 65));
  h.dispatch(cc(16, 3, 63));
  h.dispatch(cc(16, 3, 63));
  for (const n of [1, 2]) assert.equal(fmt(setsOf(h, [UNIT(n), "super1"])), fmt([0.5 + 1 / 32, 0.5, 0.5 - 1 / 32]));
});

// D32's paddle-zero rule: the One sends CC 4 = 0 just before the FX burst with each paddle-on (02 at 38.47, 41.01,
// 43.31 s). A depth 0 after a value above 8, or before any depth value (02's paddles come before its depth sweep),
// is held: dropped if the burst (ch 9 note 0) comes next, else applied with the next message or after 50 ms.
test("a depth 0 followed by the FX burst is dropped: mix keeps the knob's last value", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  for (const m of [...BURST, on(9, 16)]) h.dispatch(m);
  h.tick(200);
  for (const n of [1, 2]) assert.equal(fmt(mixOf(h, n)), fmt([pot(h, 100)]), `unit ${n}`);
});

test("a depth 0 before any depth value, then the FX burst, is dropped too (take 02's first paddle-on)", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 0));
  for (const m of BURST) h.dispatch(m);
  h.tick(200);
  assert.equal(fmt([mixOf(h, 1), mixOf(h, 2)]), fmt([[], []]));
});

test("a held depth 0 with no burst is applied after 50 ms", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  h.tick(40);
  assert.equal(fmt(mixOf(h, 1)), fmt([pot(h, 100)]), "still held at 40 ms");
  h.tick(20);
  assert.equal(fmt([mixOf(h, 1), mixOf(h, 2)]), fmt([[pot(h, 100), 0], [pot(h, 100), 0]]));
  h.tick(200);
  assert.equal(mixOf(h, 1).length, 2, "applied once");
});

test("a held depth 0 is applied before the next message that is not the burst (another knob, or the depth knob)", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  h.dispatch(cc(16, 8, 64)); // the crossfader
  const order = h.params.map(([g, k, v]) => `${k}=${v}`);
  assert.equal(fmt(order.slice(-3)), fmt(["mix=0", "mix=0", "crossfader=0.5"]));
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  h.dispatch(cc(16, 4, 3));
  assert.equal(fmt(mixOf(h, 1).slice(-3)), fmt([pot(h, 100), 0, pot(h, 3)]));
  h.tick(200);
  assert.equal(mixOf(h, 1).length, 5, "the timer of an applied zero doesn't apply it again");
});

test("platter messages between a held depth 0 and the burst neither apply nor drop it; the timer still applies one", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  for (const m of [cc(1, 6, 3), [0xe0, 17, 64], cc(2, 6, 125), [0xe1, 0, 0]]) h.dispatch(m);
  for (const m of [...BURST, on(9, 16)]) h.dispatch(m);
  h.tick(200);
  assert.equal(fmt(mixOf(h, 1)), fmt([pot(h, 100)]), "dropped by the burst");
  h.dispatch(cc(16, 4, 0));
  h.dispatch(cc(1, 6, 3));
  h.tick(60);
  assert.equal(fmt(mixOf(h, 1)), fmt([pot(h, 100), 0]), "applied by the timer");
});

test("a held depth 0 at shutdown is dropped, not applied, and its timer stopped", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(on(5, 40)); // a held pad parameter button, which shutdown releases
  h.dispatch(cc(16, 4, 0));
  vm.runInContext("RaneOne.shutdown()", h.ctx);
  h.tick(200);
  assert.equal(fmt(mixOf(h, 1)), fmt([pot(h, 100)]));
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.thrown, []);
});

test("a failure while settling the held zero is logged as RaneOne.heard's and doesn't drop the message", { skip }, () => {
  const h = loadMapping();
  h.dispatch(cc(16, 4, 100));
  h.dispatch(cc(16, 4, 0));
  h.failNext("stopTimer");
  h.dispatch(on(1, 0));
  assert.equal(h.getValue("[Channel1]", "play"), 1);
  assert.ok(h.logs.some(([level, l]) => level === "warn" && l.startsWith("RaneOne: heard failed")), fmt(h.logs));
});

test("a depth 0 after a value of 8 or less is a real turn to 0: applied at once", { skip }, () => {
  const h = loadMapping();
  for (const v of [20, 8, 0]) h.dispatch(cc(16, 4, v));
  assert.equal(fmt(mixOf(h, 1)), fmt([pot(h, 20), pot(h, 8), 0]));
});

// Tap (D32): bpm_tap on the deck whose paddle is on, deck 1 if both, a counted no-op if none; 1 on the press and 0
// on the release, to the deck the press picked.
test("Tap (note 4 ch 16) is bpm_tap on the paddled deck, deck 1 if both, counted if none", { skip }, () => {
  const h = loadMapping();
  const taps = (g) => setsOf(h, [g, "bpm_tap"]);
  h.dispatch(on(16, 4)); h.dispatch(off(16, 4));
  assert.equal(fmt([taps("[Channel1]"), taps("[Channel2]")]), fmt([[], []]));
  assert.equal(counts(h)["90 ch 16 4"], 1);
  h.dispatch(on(10, 16));
  h.dispatch(on(16, 4)); h.dispatch(off(16, 4));
  assert.equal(fmt([taps("[Channel1]"), taps("[Channel2]")]), fmt([[], [1, 0]]));
  h.dispatch(on(9, 16));
  h.dispatch(on(16, 4)); h.dispatch(off(16, 4));
  assert.equal(fmt([taps("[Channel1]"), taps("[Channel2]")]), fmt([[1, 0], [1, 0]]));
  // The paddle goes down while Tap is held: the release still ends deck 1's tap.
  h.dispatch(on(16, 4)); h.dispatch(on(9, 16, 0)); h.dispatch(on(16, 4, 0));
  assert.equal(fmt([taps("[Channel1]"), taps("[Channel2]")]), fmt([[1, 0, 1, 0], [1, 0]]));
  assert.deepEqual(h.unhandled, []);
  assert.deepEqual(h.thrown, []);
});

// Platter (M7's): CC 6 and the pitch bend on channels 1 and 2 go to RaneOne.deckN.platter.input, which only counts.
for (const n of [1, 2]) {
  test(`deck ${n}'s platter messages (CC 6 and pitch bend on ch ${n}) only count in RaneOne.deck${n}.platter`, { skip }, () => {
    const h = loadMapping();
    h.sets.length = 0;
    h.params.length = 0;
    for (const m of [cc(n, 6, 3), [0xe0 | (n - 1), 17, 64], cc(n, 6, 125), [0xe0 | (n - 1), 0, 0]]) h.dispatch(m);
    assert.equal(vm.runInContext(`RaneOne.deck${n}.platter.messages`, h.ctx), 4);
    assert.equal(vm.runInContext(`RaneOne.deck${3 - n}.platter.messages`, h.ctx), 0);
    assert.equal(fmt([h.sets, h.params, h.unhandled, h.thrown]), fmt([[], [], [], []]));
  });
}

// The XML's own comments: each <control> is preceded by one naming its row.
const RAW = readFileSync(MAPPING_XML, "utf8");
const ENTRIES = [...RAW.matchAll(/<!--((?:(?!-->)[^])*)-->\s*<control>((?:(?!<\/control>)[^])*)<\/control>/g)].map(([, comment, body]) => ({
  comment, key: body.match(/<key>([^<]*)<\/key>/)[1], status: parseInt(body.match(/<status>([^<]*)<\/status>/)[1], 16),
  midino: parseInt(body.match(/<midino>([^<]*)<\/midino>/)[1], 16),
}));

test("every <control> entry directly follows a comment", () => {
  assert.equal(ENTRIES.length, (RAW.match(/<control>/g) ?? []).length);
});

test("the platter entries are CC 6 and pitch bend on ch 1/2 to deckN.platter.input, under a comment saying M7 replaces them", () => {
  const platter = ENTRIES.filter((e) => /\.platter\.input$/.test(e.key));
  assert.equal(fmt(platter.map((e) => `${e.status.toString(16)} ${e.midino} ${e.key}`).sort()), fmt([
    "b0 6 RaneOne.deck1.platter.input", "b1 6 RaneOne.deck2.platter.input", "e0 0 RaneOne.deck1.platter.input", "e1 0 RaneOne.deck2.platter.input"]));
  assert.match(RAW, /<!--[^>]*M7 replaces[^>]*-->\s*<!--[^>]*-->\s*<control>\s*<group>\[Channel1\]<\/group>\s*<key>RaneOne\.deck1\.platter\.input/);
});

// Every entry of a control the controls CSV marks mk2 or unknown says UNVERIFIED (M6 plan, Control table).
test("every XML entry for a controls-CSV row marked mk2 or unknown carries UNVERIFIED in its comment", () => {
  const unsure = new Set(ROWS.filter((r) => r.confidence !== "capture").map((r) => `${parseInt(r.status, 16) & 0xf0},${r.ch},${r.number}`));
  assert.ok(unsure.size > 50, String(unsure.size));
  const rowOf = (e) => `${(e.status & 0xf0) === 0x80 ? 0x90 : e.status & 0xf0},${(e.status & 0x0f) + 1},${e.midino}`;
  const bare = ENTRIES.filter((e) => unsure.has(rowOf(e)) && !e.comment.includes("UNVERIFIED"));
  assert.equal(bare.length, 0, `${bare.length} without UNVERIFIED, first: ${fmt(bare.slice(0, 3).map((e) => [rowOf(e), e.comment]))}`);
  const hit = new Set(ENTRIES.map(rowOf));
  assert.equal([...unsure].filter((u) => !hit.has(u)).length, 0, "an unsure row with no entry");
});

// The census replay (M6 plan, Features): the seven census takes plus 25 (motor toggle) and 26 (strip), nothing
// unhandled and nothing thrown. The table goes to the test's diagnostics.
const TAKES = ["02-census-mixer", "03-census-d1-controls", "04-census-d1-pads", "05-census-d2-controls", "06-census-d2-pads",
  "27-census-d1-pads-shift", "28-census-d2-pads-shift", "25-motor-toggle", "26-strip"];

test("replaying the census takes plus 25 and 26 leaves zero unhandled messages and zero handler exceptions", { skip }, (t) => {
  const rows = [];
  for (const take of TAKES) {
    const h = loadMapping();
    const r = h.replay(join(CENSUS, `${take}.jsonl`));
    const changed = new Set([...r.sets, ...h.params].map(([g, k]) => `${g},${k}`));
    const warned = h.logs.filter(([level]) => level === "warn").length;
    rows.push({ take, sent: r.sent, unhandled: r.unhandled.length, thrown: r.thrown.length, warned, changed: changed.size,
      platter: vm.runInContext("RaneOne.deck1.platter.messages + RaneOne.deck2.platter.messages", h.ctx),
      first: r.unhandled[0] ?? r.thrown[0] ?? null });
  }
  t.diagnostic("take | sent | unhandled | thrown | warnings | controls changed | platter messages");
  for (const r of rows) t.diagnostic(`${r.take} | ${r.sent} | ${r.unhandled} | ${r.thrown} | ${r.warned} | ${r.changed} | ${r.platter}`);
  const bad = rows.filter((r) => r.unhandled || r.thrown || r.warned);
  assert.equal(bad.length, 0, fmt(bad));
  assert.ok(rows.every((r) => r.sent > 50), fmt(rows.map((r) => r.sent)));
});

// The debug log (M6 plan, Script structure): RaneOne.DEBUG is false in the repo; when true, init connects every
// (group, key) the mapping can change and logs `RaneOne: <group>,<key> = <value>` on each change.
test("RaneOne.DEBUG = false; is in the script exactly once (tools/install-mapping --debug rewrites that line)", () => {
  const src = readFileSync(join(MAPPING_DIR, "Rane-One-scripts.js"), "utf8");
  assert.equal((src.match(/^RaneOne\.DEBUG = false;$/gm) ?? []).length, 1);
});

const debugMapping = () => {
  const h = loadMapping();
  vm.runInContext("RaneOne.DEBUG = true; RaneOne.init('debug')", h.ctx);
  h.sets.length = 0;
  h.params.length = 0;
  h.logs.length = 0;
  return h;
};

test("with RaneOne.DEBUG off, init makes no connection; on, a change logs 'RaneOne: <group>,<key> = <value>'", { skip }, () => {
  assert.equal(loadMapping().connections.length, 0);
  const h = debugMapping();
  h.dispatch(on(1, 0));
  h.dispatch(on(9, 16));
  const lines = h.logs.filter(([, l]) => l.startsWith("RaneOne: [")).map(([, l]) => l);
  assert.ok(lines.includes("RaneOne: [Channel1],play = 1"), fmt(lines));
  assert.ok(lines.includes("RaneOne: [EffectRack1_EffectUnit1],group_[Channel1]_enable = 1"), fmt(lines));
  const keys = h.connections.map((c) => `${c.group},${c.key}`);
  assert.equal(new Set(keys).size, keys.length, "one connection per (group, key)");
  assert.equal(keys.filter((k) => k.endsWith(",playposition")).length, 0, "playposition would flood the log");
  assert.ok(keys.includes("[Channel1],sync_enabled") && keys.includes("[Channel1],beatsync"));
});

// M6-07's dev-Mixxx check reads D27's rate_ratio = 1 + rate × rateRange × rate_dir off the log, so the pitch fader
// connects rate_ratio too (Mixxx computes it; the mapping never sets it).
test("with RaneOne.DEBUG on, the pitch fader's rate_ratio is connected on both decks", { skip }, () => {
  const keys = debugMapping().connections.map((c) => `${c.group},${c.key}`);
  assert.ok(keys.includes("[Channel1],rate_ratio") && keys.includes("[Channel2],rate_ratio"), fmt(keys.filter((k) => k.includes("rate"))));
});

test("with RaneOne.DEBUG on, every control the census replay changes has a debug connection", { skip }, () => {
  const missing = new Set();
  for (const take of TAKES) {
    const h = debugMapping();
    const keys = new Set(h.connections.filter((c) => c.isConnected).map((c) => `${c.group},${c.key}`));
    const r = h.replay(join(CENSUS, `${take}.jsonl`));
    // playposition is left out on purpose: Mixxx moves it all the time a deck plays.
    for (const [g, k] of [...r.sets, ...h.params]) if (k !== "playposition" && !keys.has(`${g},${k}`)) missing.add(`${take}: ${g},${k}`);
    assert.equal(r.thrown.length, 0, fmt(r.thrown[0]));
  }
  assert.equal(missing.size, 0, fmt([...missing].slice(0, 5)));
});

test("a debug connection that fails leaves the others connected", { skip }, () => {
  const h = loadMapping();
  h.failNext("makeConnection");
  vm.runInContext("RaneOne.DEBUG = true; RaneOne.init('debug')", h.ctx);
  assert.ok(h.connections.length > 100, String(h.connections.length));
  assert.equal(h.logs.filter(([level, l]) => level === "warn" && l.includes("debugConnect")).length, 1);
});

test("debug connections skip samplers past [App],num_samplers (Mixxx warns on an unknown control)", { skip }, () => {
  const h = loadMapping();
  h.setValue("[App]", "num_samplers", 4);
  vm.runInContext("RaneOne.DEBUG = true; RaneOne.init('debug')", h.ctx);
  const samplers = new Set(h.connections.filter((c) => c.group.startsWith("[Sampler")).map((c) => c.group));
  assert.equal(fmt([...samplers].sort()), fmt(["[Sampler1]", "[Sampler2]", "[Sampler3]", "[Sampler4]"]));
});
