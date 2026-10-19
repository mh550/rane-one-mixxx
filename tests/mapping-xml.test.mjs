// The mapping as Mixxx loads it: mapping/Rane-One.midi.xml plus its plain scripts (M1 plan, Mapping skeleton).
// The XML is checked with a small well-formedness parser (zero dependencies, D5), enough for the mapping's
// subset: declaration, comments, elements, attributes, text. No DTD, CDATA or processing instructions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const MAPPING = join(dirname(fileURLToPath(import.meta.url)), "..", "mapping");
const XML = join(MAPPING, "Rane-One.midi.xml");

// Returns the root element as { name, attrs, children } (text dropped); throws on anything not well-formed.
function parseXml(src) {
  let i = 0;
  const fail = (why) => { throw new Error(`${why} at offset ${i}`); };
  const NAME = /[A-Za-z_][\w.-]*/y;
  const name = () => { NAME.lastIndex = i; const m = NAME.exec(src) ?? fail("expected a name"); i = NAME.lastIndex; return m[0]; };
  const ws = () => { while (/\s/.test(src[i] ?? "")) i++; };
  const skipMisc = () => {
    for (;;) {
      ws();
      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        if (end < 0 || src.slice(i + 4, end).includes("--")) fail("bad comment");
        i = end + 3;
      } else return;
    }
  };
  const text = (s) => { if (/[<&]/.test(s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, ""))) fail("bad text"); };
  const element = () => {
    if (src[i++] !== "<") fail("expected <");
    const el = { name: name(), attrs: {}, children: [] };
    for (;;) {
      const before = i;
      ws();
      if (src.startsWith("/>", i)) { i += 2; return el; }
      if (src[i] === ">") { i++; break; }
      if (i === before) fail("expected whitespace before an attribute");
      const key = name();
      ws(); if (src[i++] !== "=") fail("expected =");
      ws(); const q = src[i++]; if (q !== '"' && q !== "'") fail("expected a quote");
      const end = src.indexOf(q, i); if (end < 0) fail("unterminated attribute");
      const value = src.slice(i, end); text(value);
      if (Object.hasOwn(el.attrs, key)) fail(`duplicate attribute ${key}`);
      el.attrs[key] = value; i = end + 1;
    }
    for (;;) {
      const lt = src.indexOf("<", i); if (lt < 0) fail(`unclosed <${el.name}>`);
      text(src.slice(i, lt)); i = lt;
      if (src.startsWith("<!--", i)) { skipMisc(); continue; }
      if (src.startsWith("</", i)) {
        i += 2; if (name() !== el.name) fail(`mismatched </…> for <${el.name}>`);
        ws(); if (src[i++] !== ">") fail("expected >");
        return el;
      }
      el.children.push(element());
    }
  };
  if (src.startsWith("﻿")) i = 1;
  if (src.startsWith("<?xml", i)) { const end = src.indexOf("?>", i); if (end < 0) fail("bad declaration"); i = end + 2; }
  skipMisc();
  const root = element();
  skipMisc();
  if (i !== src.length) fail("content after the root element");
  return root;
}

const all = (el, name) => [...(el.name === name ? [el] : []), ...el.children.flatMap((c) => all(c, name))];
const child = (el, name) => el.children.find((c) => c.name === name);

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

test("the script list is rane-one-platter.js then Rane-One-scripts.js (prefix RaneOne) and matches mapping/", () => {
  const files = all(parseXml(readFileSync(XML, "utf8")), "file").map((f) => [f.attrs.filename, f.attrs.functionprefix ?? ""]);
  assert.deepEqual(files, [["rane-one-platter.js", ""], ["Rane-One-scripts.js", "RaneOne"]]);
  const onDisk = readdirSync(MAPPING).filter((f) => f.endsWith(".js")).sort();
  assert.deepEqual(files.map(([f]) => f).sort(), onDisk);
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

// Loads both scripts into one context, in Mixxx's order. Mixxx's own objects throw on any use, so a handler that
// reaches them unguarded would throw here.
function load(log, warn = log, globals = {}) {
  const hostile = new Proxy({}, { get() { throw new Error("Mixxx object used"); } });
  const ctx = vm.createContext({ console: { log, warn }, engine: hostile, midi: hostile, script: hostile, ...globals });
  for (const f of ["rane-one-platter.js", "Rane-One-scripts.js"]) vm.runInContext(readFileSync(join(MAPPING, f), "utf8"), ctx);
  return ctx;
}

test("RaneOne.init and RaneOne.shutdown each log exactly one line", () => {
  const lines = [];
  const { RaneOne } = load((...a) => lines.push(a.join(" ")));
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
  const handlers = handlersOf(RaneOne);
  assert.ok(["RaneOne.init", "RaneOne.shutdown"].every((n) => handlers.some(([p]) => p === n)));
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
