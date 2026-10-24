// The platter core must stay pure (CLAUDE.md, Code rules): no Mixxx global and no module syntax, so Mixxx's
// QJSEngine and Node's vm load the same file. Unlike mapping-xml.test.mjs this greps the raw source, comments
// included (docs/plans/2026-10-19-M4-platter-core.md, Loading: "not even in comments").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadPlatter, PLATTER_JS } from "./helpers/load-platter.mjs";

const src = readFileSync(PLATTER_JS, "utf8");

for (const word of ["engine", "midi", "print", "require", "import", "export", "module"]) {
  test(`rane-one-platter.js never says \`${word}\``, () => {
    const hits = src.split("\n").flatMap((line, i) => (new RegExp(`\\b${word}\\b`).test(line) ? [`${i + 1}: ${line}`] : []));
    assert.deepEqual(hits, []);
  });
}

test("it loads in a vm context with no globals and defines only RaneOnePlatter", () => {
  const context = {};
  vm.runInNewContext(src, context);
  assert.deepEqual(Object.keys(context), ["RaneOnePlatter"]);
});

test("loadPlatter returns the core with frozen DEFAULTS and createDecoder", () => {
  const P = loadPlatter();
  assert.equal(typeof P.createDecoder, "function");
  assert.ok(Object.isFrozen(P.DEFAULTS));
  assert.equal(P.DEFAULTS.TICK_MOD, 128);
  assert.equal(P.DEFAULTS.TIMER_MOD, 16384);
});

test("two loads share no state", () => {
  const a = loadPlatter();
  const b = loadPlatter();
  assert.notEqual(a, b);
  assert.notEqual(a.DEFAULTS, b.DEFAULTS);
  assert.notEqual(a.createDecoder, b.createDecoder);
});

// M4-08 step 2: the header comment lists every constant with its capture citation or UNVERIFIED.
function headerConstants(source) {
  const header = source.slice(0, source.indexOf("var RaneOnePlatter"));
  const entries = new Map();
  let key = null;
  for (const line of header.split("\n")) {
    const named = /^\/\/ {3}([A-Z][A-Z0-9_]+)\b(.*)/.exec(line);
    if (named) {
      // "EURO_MIN_CUTOFF_HZ 1, EURO_BETA 10, …" names several constants on one line.
      const names = [...line.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b(?= [-"0-9])/g)].map((m) => m[1]);
      key = names;
      for (const n of names) entries.set(n, line);
    } else if (key && /^\/\/ {20,}/.test(line)) {
      for (const n of key) entries.set(n, entries.get(n) + "\n" + line);
    } else {
      key = null;
    }
  }
  return entries;
}

test("the header lists every DEFAULTS constant with a capture citation, a decision or UNVERIFIED", () => {
  const P = loadPlatter();
  const entries = headerConstants(src);
  const missing = Object.keys(P.DEFAULTS).filter((k) => !entries.has(k));
  assert.deepEqual(missing, []);
  // "census NN" is a take of captures/2026-10-23-census/ (M5-04), which the header names
  const uncited = [...entries].filter(([, text]) => !/capture|census \d\d|UNVERIFIED|\bD\d+\b/.test(text)).map(([k]) => k);
  assert.deepEqual(uncited, []);
  assert.match(src.slice(0, 2000), /captures\/2026-10-19-quick\/platter\.jsonl/);
  assert.match(src.slice(0, 2000), /"census NN" is take NN of\s*\/\/ captures\/2026-10-23-census\//);
});

// M4-08 review #7: Node accepts syntax that Mixxx 2.5's QJSEngine may not. The core keeps to ES2016-era syntax.
for (const [what, re] of [
  ["optional chaining", /\?\.(?![0-9])/],
  ["nullish coalescing", /\?\?/],
  ["class syntax", /\bclass\b/],
  ["private fields", /#[A-Za-z_]/],
  ["BigInt literals", /\b\d+n\b/],
  ["Array.prototype.at", /\.at\(/],
  ["async functions", /\basync\b|\bawait\b/],
]) {
  test(`rane-one-platter.js code uses no ${what}`, () => {
    const code = src.split("\n").filter((line) => !/^\s*\/\//.test(line));
    const hits = code.flatMap((line, i) => (re.test(line.replace(/\/\/.*$/, "")) ? [line.trim()] : []));
    assert.deepEqual(hits, []);
  });
}

// M5-10 step 3: an UNVERIFIED constant names the HARDWARE-TESTS.md round 2 step that answers it, or says why no
// round 2 step can ("not a round 2 item", "no round 2 step"). A bare "(round 2)" is not enough.
function headerSentences(source) {
  const header = source.slice(0, source.indexOf("var RaneOnePlatter"));
  const text = header.split("\n").map((l) => l.replace(/^\/\/\s*/, "")).join(" ").replace(/\s+/g, " ");
  return text.split(/(?<=[.;:)])\s+(?=[A-Z(])/);
}

test("every UNVERIFIED in the header names its round 2 step or why there is none", () => {
  const bad = headerSentences(src).filter(
    (s) => /UNVERIFIED/.test(s) && !/round 2 steps? \d|not a round 2 item|no round 2 step/.test(s));
  assert.deepEqual(bad, []);
});

test("every round 2 the header mentions names a step", () => {
  const bad = headerSentences(src).filter((s) => /round 2(?! steps? \d)(?! item)(?! step can)/.test(s));
  assert.deepEqual(bad, []);
});

test("the round 2 steps the header names exist in HARDWARE-TESTS.md", () => {
  const hw = readFileSync(new URL("../HARDWARE-TESTS.md", import.meta.url), "utf8");
  const round2 = hw.slice(hw.indexOf("## Round 2"));
  const rows = new Set([...round2.matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1])));
  const named = [...src.slice(0, src.indexOf("var RaneOnePlatter")).matchAll(/round 2 steps? ([\d, and]+)/g)]
    .flatMap((m) => m[1].match(/\d+/g).map(Number));
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((n) => !rows.has(n)), []);
});
