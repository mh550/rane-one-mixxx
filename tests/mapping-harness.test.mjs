// The fake Mixxx itself (tests/helpers/fake-mixxx.mjs, M6 plan § Test harness): loading a mapping in Mixxx's
// order, dispatching through the XML's <control> table, recording engine calls, refusing MIDI output, and running
// Mixxx's own Components inside it. The dispatch tests use a synthetic mapping (tests/fixtures/mapping-harness/).
//
// These tests need Mixxx 2.5.6's controller scripts (midi-components-0.0.js, common-controller-scripts.js) from the
// org.mixxx.Mixxx Flatpak, or RANE_MIXXX_CONTROLLERS. When they are missing, every test that needs them is skipped
// with the reason (node --test prints it); the skip test at the end runs everywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, join } from "node:path";
import vm from "node:vm";
import { controllersDir, loadMapping, readMapping, MAPPING_DIR, MAPPING_XML } from "./helpers/fake-mixxx.mjs";
import { tempDir } from "./helpers/temp.mjs";

const FIXTURES = new URL("./fixtures/mapping-harness/", import.meta.url).pathname;
const PROBE = join(FIXTURES, "Probe.midi.xml");
const { skip, dir: MIXXX_DIR } = controllersDir();
const probe = () => loadMapping({ xml: PROBE });

test("loads Rane-One.midi.xml's scripts in Mixxx's order and calls RaneOne.init", { skip }, () => {
  const h = loadMapping();
  const { scriptFiles } = readMapping(MAPPING_XML);
  assert.deepEqual(h.loaded.map((f) => basename(f)), ["common-controller-scripts.js", ...scriptFiles.map((f) => f.filename)]);
  for (const f of h.loaded) {
    const own = scriptFiles.some((s) => s.filename === basename(f) && s.filename !== "midi-components-0.0.js");
    assert.equal(f, join(own ? MAPPING_DIR : MIXXX_DIR, basename(f)), "mapping files from mapping/, the rest from Mixxx");
  }
  assert.equal(typeof h.ctx.components?.Button, "function", "Components is loaded");
  assert.ok(h.logs.some(([l, t]) => l === "log" && t === "RaneOne: init Midi Through Port-0"), JSON.stringify(h.logs.slice(0, 3)));
  assert.deepEqual(h.thrown, []);
  assert.equal(h.midiReads, 0);
});

test("dispatches the three-message fixture through the <control> table and records setValue as [group, control, value]", { skip }, () => {
  const h = probe();
  assert.deepEqual([...h.ctx.Probe.initArgs], ["Midi Through Port-0", false]);
  const r = h.replay(join(FIXTURES, "three-messages.jsonl"));
  assert.equal(r.sent, 3);
  assert.deepEqual(r.unhandled, []);
  assert.deepEqual(r.thrown, []);
  // The note-on and its note-off (0x80, its own <control> entry) reach the Button; CC 22 reaches the Pot.
  assert.deepEqual(r.sets, [["[Channel1]", "cue_default", 1], ["[Channel1]", "cue_default", 0]]);
  assert.equal(h.params.length, 1);
  assert.deepEqual(h.params[0].slice(0, 2), ["[Channel1]", "volume"]);
  assert.ok(Math.abs(h.params[0][2] - 99 / 126) < 1e-12, String(h.params[0][2]));
  assert.equal(h.getParameter("[Channel1]", "volume"), h.params[0][2]);
  assert.equal(h.getValue("[Channel1]", "volume"), 0, "values and parameters are separate stores");
});

test("dispatch calls the key like Mixxx: channel from the status, `this` is the key's owner, group from the XML", { skip }, () => {
  const h = probe();
  assert.equal(h.dispatch([0xb1, 0x17, 42]), 1);
  const { plain } = h.ctx.Probe;
  assert.equal(plain.self, plain);
  assert.deepEqual([...plain.seen], [1, 0x17, 42, 0xb1, "[Channel2]"]);
  assert.deepEqual(h.sets, [["[Channel2]", "probe", 42]]);
});

test("a message with no <control> entry goes to unhandled, exactly by status byte", { skip }, () => {
  const h = probe();
  assert.equal(h.dispatch([0xb0, 63, 1]), 0);
  assert.equal(h.dispatch([0x81, 0x01, 0]), 0, "a note-off on another channel has no entry");
  assert.deepEqual(h.unhandled, [{ status: 0xb0, ch: 1, number: 63, value: 1 }, { status: 0x81, ch: 2, number: 1, value: 0 }]);
  assert.deepEqual(h.sets, []);
});

test("midi.sendShortMsg and midi.sendSysexMsg throw in the fake, and reads of midi are counted", { skip }, () => {
  const h = probe();
  assert.throws(() => vm.runInContext("midi.sendShortMsg(0x90, 1, 127)", h.ctx), /sendShortMsg refused/);
  assert.throws(() => vm.runInContext("midi.sendSysexMsg([0xf0, 0xf7], 2)", h.ctx), /sendSysexMsg refused/);
  assert.equal(h.midiReads, 2);
  // An unguarded handler that sends: the exception escapes it and the harness records it.
  h.dispatch([0x91, 0x07, 127]);
  assert.equal(h.thrown.length, 1);
  assert.equal(h.thrown[0].what, "Probe.sender.input");
  assert.match(h.thrown[0].error, /sendShortMsg refused/);
});

test("components.Button and components.Pot work in the fake: the Pot sets [Channel1],volume with soft takeover", { skip }, () => {
  const h = probe();
  // The Button connected its output at construction (Components' outConnect) and its trigger sent nothing.
  assert.ok(h.connections.some((c) => c.group === "[Channel1]" && c.key === "cue_default" && c.isConnected));
  assert.equal(h.midiReads, 0);
  // Components' Pot turns soft takeover on at its first input (Pot.input -> connect), not at construction.
  assert.deepEqual(h.takeovers, []);
  h.dispatch([0xb0, 22, 0]);
  h.dispatch([0xb0, 22, 127]);
  assert.deepEqual(h.params, [["[Channel1]", "volume", 0], ["[Channel1]", "volume", 1]]);
  assert.deepEqual(h.takeovers, [["[Channel1]", "volume", true]]);
  h.dispatch([0x90, 1, 127]);
  assert.deepEqual(h.sets, [["[Channel1]", "cue_default", 1]]);
  assert.deepEqual(h.thrown, []);
  assert.deepEqual(h.logs.filter(([l]) => l === "warn"), []);
});

test("failNext makes the next engine call throw once; a method the fake lacks throws with its name", { skip }, () => {
  const h = probe();
  h.failNext("setValue");
  h.dispatch([0xb1, 0x17, 1]);
  h.dispatch([0xb1, 0x17, 2]);
  assert.equal(h.thrown.length, 1);
  assert.match(h.thrown[0].error, /setValue failed \(failNext\)/);
  assert.deepEqual(h.sets, [["[Channel2]", "probe", 2]]);
  assert.throws(() => vm.runInContext("engine.brake(1, true)", h.ctx), /fake engine has no brake/);
  assert.deepEqual(h.calls.at(-1), ["brake", 1, true]);
});

test("engine values are numbers, NaN is refused with a warning, and connections fire after the handler", { skip }, () => {
  const h = probe();
  const fired = [];
  vm.runInContext("engine.makeConnection('[Channel1]', 'play', function (v, g, k) { __fired.push([v, g, k]); })", Object.assign(h.ctx, { __fired: fired }));
  vm.runInContext("engine.setValue('[Channel1]', 'play', true); engine.setValue('[Channel1]', 'play', NaN)", h.ctx);
  assert.deepEqual(h.sets, [["[Channel1]", "play", 1]]);
  assert.deepEqual(fired, [], "queued, not run inside setValue");
  h.flush();
  assert.deepEqual(fired.map((f) => [...f]), [[1, "[Channel1]", "play"]]);
  assert.match(h.logs.at(-1)[1], /refused NaN/);
  assert.equal(h.getValue("[Channel1]", "rateRange"), 0.5);
  assert.equal(h.getValue("[Channel2]", "rate_dir"), 1);
});

test("timers run when the harness ticks, one-shot once and repeating until stopped", { skip }, () => {
  const h = probe();
  const runs = [];
  Object.assign(h.ctx, { __runs: runs });
  const once = vm.runInContext("engine.beginTimer(100, \"__runs.push('once');\", true)", h.ctx);
  const every = vm.runInContext("engine.beginTimer(30, function () { __runs.push('every'); })", h.ctx);
  assert.ok(once > 0 && every > 0 && once !== every);
  h.tick(99);
  assert.deepEqual(runs, ["every", "every", "every"]);
  h.tick(1);
  assert.deepEqual(runs.slice(3), ["once"]);
  vm.runInContext(`engine.stopTimer(${every})`, h.ctx);
  h.tick(1000);
  assert.equal(runs.length, 4);
  vm.runInContext("engine.beginTimer(5, function () { __runs.push('fast'); }, true)", h.ctx);
  assert.match(h.logs.at(-1)[1], /beginTimer\(5\) runs at 20 ms/);
  h.tick(19);
  assert.equal(runs.length, 4);
  h.tick(1);
  assert.equal(runs.at(-1), "fast");
});

test("failAll makes every engine call throw until turned off", { skip }, () => {
  const h = probe();
  h.failAll();
  h.dispatch([0xb0, 22, 64]);
  h.dispatch([0x90, 1, 127]);
  assert.equal(h.thrown.length, 2);
  h.failAll(false);
  h.dispatch([0xb0, 22, 64]);
  assert.equal(h.thrown.length, 2);
  assert.equal(h.params.length, 1);
});

test("shutdown calls each prefix's shutdown", { skip }, () => {
  const h = probe();
  h.shutdown();
  assert.equal(h.ctx.Probe.shutDown, true);
});

test("without Mixxx's controller scripts the harness returns an explicit skip, not a failure", () => {
  const empty = tempDir("fake-mixxx-");
  const r = loadMapping({ env: { RANE_MIXXX_CONTROLLERS: empty } });
  assert.deepEqual(Object.keys(r), ["skip"]);
  assert.match(r.skip, /Mixxx's controller scripts not found: common-controller-scripts\.js, midi-components-0\.0\.js missing in /);
  assert.match(controllersDir({ RANE_MIXXX_CONTROLLERS: join(empty, "nope") }).skip, /missing in .*nope$/);
});
