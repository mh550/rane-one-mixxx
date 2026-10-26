// The mapping as Mixxx loads it: mapping/Rane-One.midi.xml plus its plain scripts (M1 plan, Mapping skeleton).
// The XML is checked with the small well-formedness parser in tests/helpers/xml.mjs (zero dependencies, D5).
// The scripts load with Mixxx's midi-components-0.0.js (the first <file>, Mixxx's own copy) when the
// org.mixxx.Mixxx Flatpak is installed, and without it otherwise, so the safety tests run everywhere; the tests
// that need the fake Mixxx (tests/helpers/fake-mixxx.mjs) are skipped with the reason when it is absent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseXml, all, child } from "./helpers/xml.mjs";
import { controllersDir, loadMapping, readMapping } from "./helpers/fake-mixxx.mjs";

const MAPPING = join(dirname(fileURLToPath(import.meta.url)), "..", "mapping");
const XML = join(MAPPING, "Rane-One.midi.xml");
const MIDI_MAP = join(MAPPING, "..", "reference", "rane-one-mk1-midi-map.csv");
const { skip, dir: MIXXX_DIR } = controllersDir();
// Mixxx's own library, found in its system controllers directory, not in mapping/ (M6 plan, Script structure).
const COMPONENTS = "midi-components-0.0.js";

test("parseXml rejects malformed XML", () => {
  for (const bad of ["<a>", "<a></b>", "<a><b></a></b>", "<a x='1' x='2'/>", "<a/><b/>", "<a>&</a>", "<a x=1/>", "<a><!-- -- --></a>"]) {
    assert.throws(() => parseXml(bad), undefined, bad);
  }
  assert.equal(parseXml("<?xml version='1.0'?>\n<!-- c --><a x=\"1\"><b/>t&amp;<c></c></a>\n").children.length, 2);
});

test("Rane-One.midi.xml parses as a Mixxx controller mapping for the Rane ONE", () => {
  const root = parseXml(readFileSync(XML, "utf8"));
  assert.equal(root.name, "MixxxControllerPreset");
  assert.equal(root.attrs.schemaVersion, "1");
  const controller = child(root, "controller");
  assert.equal(controller?.attrs.id, "Rane ONE");
  assert.ok(child(root, "info") && child(child(root, "info"), "name"), "<info><name> present");
});

test("the script list is midi-components-0.0.js, rane-one-platter.js, Rane-One-scripts.js (prefix RaneOne); mapping/ holds the last two", () => {
  const files = all(parseXml(readFileSync(XML, "utf8")), "file").map((f) => [f.attrs.filename, f.attrs.functionprefix ?? ""]);
  assert.deepEqual(files, [[COMPONENTS, ""], ["rane-one-platter.js", ""], ["Rane-One-scripts.js", "RaneOne"]]);
  const onDisk = readdirSync(MAPPING).filter((f) => f.endsWith(".js")).sort();
  assert.deepEqual(files.map(([f]) => f).filter((f) => f !== COMPONENTS).sort(), onDisk);
});

test("midi-components-0.0.js is in Mixxx's controllers directory", { skip }, () => {
  assert.ok(readdirSync(MIXXX_DIR).includes(COMPONENTS), MIXXX_DIR);
});

test("the mapping has no output element (D9: nothing is sent to the controller)", () => {
  const root = parseXml(readFileSync(XML, "utf8"));
  assert.deepEqual(all(root, "outputs"), []);
  assert.deepEqual(all(root, "output"), []);
  assert.doesNotMatch(readFileSync(XML, "utf8"), /<\s*outputs?\b/);
});

test("node --check passes on both scripts", () => {
  for (const f of ["rane-one-platter.js", "Rane-One-scripts.js"]) {
    const r = spawnSync(process.execPath, ["--check", join(MAPPING, f)], { encoding: "utf8" });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

// Strips // and /* */ comments; good enough for these plain scripts, which keep no comment markers in strings.
const code = (f) => readFileSync(join(MAPPING, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("rane-one-platter.js is pure: no engine, midi, print or console reference", () => {
  assert.doesNotMatch(code("rane-one-platter.js"), /\b(engine|midi|print|console|script|components)\b/);
  assert.doesNotMatch(code("rane-one-platter.js"), /\b(import|export|require)\b/);
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(join(MAPPING, "rane-one-platter.js"), "utf8"), ctx);
  assert.equal(typeof ctx.RaneOnePlatter, "object");
  assert.notEqual(ctx.RaneOnePlatter, null);
});

test("no script sends MIDI (no midi.send* call)", () => {
  for (const f of readdirSync(MAPPING).filter((f) => f.endsWith(".js"))) {
    assert.doesNotMatch(code(f), /\bmidi\s*\.\s*send/, f);
  }
});

// Loads the XML's scripts into one context, in Mixxx's order, Components from Mixxx's directory (left out when
// Mixxx is not installed). Mixxx's own objects throw on any use, so a handler that reaches them unguarded would
// throw here.
function load(log, warn = log, globals = {}) {
  const hostile = new Proxy({}, { get() { throw new Error("Mixxx object used"); } });
  const ctx = vm.createContext({ console: { log, warn }, engine: hostile, midi: hostile, script: hostile, ...globals });
  for (const { filename } of readMapping(XML).scriptFiles) {
    if (filename === COMPONENTS && !MIXXX_DIR) continue;
    vm.runInContext(readFileSync(join(filename === COMPONENTS ? MIXXX_DIR : MAPPING, filename), "utf8"), ctx);
  }
  return ctx;
}

test("RaneOne.init and RaneOne.shutdown each log exactly one line", () => {
  const lines = [];
  // A working engine: this is about what init and shutdown log; the hostile-engine tests below cover throwing.
  const engine = new Proxy({}, { get: () => () => 0 });
  const { RaneOne } = load((...a) => lines.push(a.join(" ")), undefined, { engine });
  RaneOne.init("Midi Through Port-0", true);
  assert.deepEqual(lines, ["RaneOne: init Midi Through Port-0"]);
  RaneOne.shutdown();
  assert.deepEqual(lines, ["RaneOne: init Midi Through Port-0", "RaneOne: shutdown"]);
});

// Every function reachable from RaneOne, nested objects and arrays included (later decks, components).
function handlersOf(RaneOne) {
  const handlers = [];
  const walk = (obj, path, seen) => {
    if (obj === null || typeof obj !== "object" || seen.has(obj)) return;
    seen.add(obj);
    for (const k of Object.keys(obj)) {
      if (obj === RaneOne && k === "guard") continue;
      if (typeof obj[k] === "function") handlers.push([`${path}.${k}`, obj, k]);
      else walk(obj[k], `${path}.${k}`, seen);
    }
  };
  walk(RaneOne, "RaneOne", new Set());
  return handlers;
}

test("no RaneOne handler can throw, even when logging and Mixxx's objects throw", () => {
  const { RaneOne } = load(() => { throw new Error("console broken"); });
  RaneOne.init("Midi Through Port-0", false);
  const handlers = handlersOf(RaneOne);
  assert.ok(["RaneOne.init", "RaneOne.shutdown"].every((n) => handlers.some(([p]) => p === n)));
  for (const [path, obj, k] of handlers) {
    assert.doesNotThrow(() => obj[k](0, 0x90, 0x3c, 0x7f, "[Channel1]"), path);
    assert.doesNotThrow(() => obj[k](), path);
  }
});

// The test above stops at init's first console call; here logging works, so init builds the decks with Mixxx's
// objects hostile, and every function it built (component inputs, wrapped or own) is called the same way.
test("no handler init builds can throw when Mixxx's engine, midi and script objects throw", { skip }, () => {
  const { RaneOne } = load(() => {});
  RaneOne.init("Midi Through Port-0", false);
  assert.equal(typeof RaneOne.deck1?.cue?.input, "function", "init built deck 1");
  const handlers = handlersOf(RaneOne);
  assert.ok(handlers.some(([p]) => p === "RaneOne.deck2.sync.unshifted.input"), "reaches the layers' own inputs");
  for (const [path, obj, k] of handlers) {
    assert.doesNotThrow(() => obj[k](0, 0x90, 0x3c, 0x7f, "[Channel1]"), path);
    assert.doesNotThrow(() => obj[k](), path);
  }
});

// Review finding (M1-06): the lexical check misses `midi["sendShortMsg"]` or an alias, and the hostile proxy's
// error is swallowed by the guard. Here engine and script work, and any read of a `midi` property is recorded.
test("no RaneOne handler touches the midi object (no output at night, D9)", () => {
  const reads = [];
  const fn = () => 0;
  const permissive = new Proxy(fn, { get: () => permissive, apply: () => 0 });
  const midi = new Proxy({}, { get(_, k) { reads.push(String(k)); return fn; } });
  const { RaneOne } = load(() => {}, () => {}, { engine: permissive, script: permissive, midi });
  RaneOne.init("Midi Through Port-0", false);
  for (const [, obj, k] of handlersOf(RaneOne)) {
    obj[k](0, 0x90, 0x3c, 0x7f, "[Channel1]");
    obj[k]();
  }
  assert.deepEqual(reads, []);
});

// At Warning level (console.warn), so the dev loop's "loads cleanly" check and a gig's default log both show it.
test("guard warns once about a handler's failure and returns undefined", () => {
  const lines = [], warnings = [];
  const { RaneOne } = load((...a) => lines.push(a.join(" ")), (...a) => warnings.push(a.join(" ")));
  const h = RaneOne.guard("probe", () => { throw new Error("boom"); });
  assert.equal(h(), undefined);
  assert.equal(h(), undefined);
  assert.deepEqual(warnings, ["RaneOne: probe failed: Error: boom"]);
  assert.deepEqual(lines, []);
  const self = {};
  assert.equal(RaneOne.guard("this", function() { return this; }).call(self), self);
});

// Every <control> key, as Mixxx evaluates it at a message, is a function once the scripts are loaded and init ran.
test("every <control> in the XML names a function that exists after loading", { skip }, () => {
  const h = loadMapping();
  assert.deepEqual(h.thrown, []);
  const missing = h.controls.filter((c) => vm.runInContext(`(function () { try { return typeof (${c.key}); } catch (e) { return "throws"; } })()`, h.ctx) !== "function");
  assert.equal(missing.length, 0, `${missing.length} of ${h.controls.length}, first: ${missing[0]?.key}`);
});

// Every key is RaneOne.guard'ed, directly or by RaneOne.guardInputs (M6 plan, Script structure): a Components
// prototype input reached through a key would otherwise run unguarded.
test("every <control> key resolves to a guarded function", { skip }, () => {
  const h = loadMapping();
  const bare = h.controls.filter((c) => vm.runInContext(`(${c.key}).guarded === true`, h.ctx) !== true);
  assert.equal(bare.length, 0, `${bare.length} unguarded, first: ${bare[0]?.key}`);
});

// handlersOf() walks own properties, so a <control> key that is a Components prototype method
// (`RaneOne.deck1.play.input` is Button.prototype.input) is only reached here: called as Mixxx calls it, with
// every engine call throwing, no entry may let an exception out (CLAUDE.md: handlers never throw).
test("every <control> entry survives an engine that throws on every call", { skip }, () => {
  const h = loadMapping();
  h.failAll();
  for (const c of h.controls) for (const v of [0, 64, 127]) h.dispatch([c.status, c.midino, v]);
  assert.equal(h.thrown.length, 0, `${h.thrown.length} escaped, first: ${JSON.stringify(h.thrown[0])}`);
});

// One row of the census MIDI map is (status, channel, number); its <control> entries are keyed by the exact
// status byte, and a note needs its note-off (0x8n) entry too (M6-01 discovery: the One releases with 0x8n).
// The platter rows (CC 6 and pitch bend on channels 1/2) are M7's, routed by M6-06.
function censusRows() {
  const lines = readFileSync(MIDI_MAP, "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  const head = lines.shift().split(",");
  const col = (n) => head.indexOf(n);
  return lines.map((l) => l.split(",")).map((r) => ({
    control: r[col("control")], kind: parseInt(r[col("status")], 16) & 0xf0, ch: Number(r[col("channel")]), number: Number(r[col("number")]),
  })).filter((r) => !(r.kind === 0xe0 || (r.kind === 0xb0 && r.number === 6 && r.ch <= 2)));
}

test("the census MIDI map parses to rows with a status kind, channel and number", () => {
  const rows = censusRows();
  assert.ok(rows.length > 100, String(rows.length));
  assert.ok(rows.every((r) => [0x90, 0xb0].includes(r.kind) && r.ch >= 1 && r.ch <= 16 && Number.isInteger(r.number)), JSON.stringify(rows.find((r) => !(r.ch >= 1))));
});

test("every census row except the platter pair has a <control> entry (0x9n rows also 0x8n)", { todo: "M6-03..M6-06 add the entries; M6-06 turns this on" }, () => {
  const have = new Set(readMapping(XML).controls.map((c) => `${c.status},${c.midino}`));
  const missing = [];
  for (const r of censusRows()) {
    const statuses = r.kind === 0x90 ? [0x90, 0x80] : [r.kind];
    for (const s of statuses) if (!have.has(`${s | (r.ch - 1)},${r.number}`)) missing.push(`${r.control} (0x${(s | (r.ch - 1)).toString(16)})`);
  }
  assert.equal(missing.length, 0, `${missing.length} missing, first: ${missing.slice(0, 5).join("; ")}`);
});
