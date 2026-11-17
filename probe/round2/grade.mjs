#!/usr/bin/env node
// Round 2 of the model probe: grade one model reply against the answer key, mechanically.
//
//   node probe/round2/grade.mjs <reply-file>
//
// <reply-file> is the model's raw reply text, or the Cursor CLI's stdout with --output-format json (one object with a
// `result` string) or stream-json (one event per line). The JSON answer is the last fenced block tagged `json`.
// stdout: { parsed, facts: [{ id, ok, scored, got, want }], score, total, guessBaseline }. A fact marked
// `"scored": false` in facts.json is graded and reported with scored: false, but score and total leave it out.
// guessBaseline is what a guess-only reply scores (facts.json, from examples/guess-reply.md): read every score
// against it. Exit 0 graded, 1 no parsable json block, 2 usage. No dependencies; it reads only the reply and
// facts.json beside this file.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Loaded on first use, so derive-facts.mjs can grade against the key it has just built even when facts.json is stale.
let KEY = null;
const defaultKey = () => (KEY ??= JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "facts.json"), "utf8")));

const tryJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// The CLI's output → the model's reply text. A json `result`, else stream-json's last `result` event, else its
// assistant text segments joined with no separator (as the CLI joins them), else the file as it is.
export function replyText(raw) {
  const whole = tryJson(raw.trim());
  if (isObject(whole) && typeof whole.result === "string") return whole.result;
  const lines = raw.split("\n").filter((l) => l.trim() !== "");
  const events = lines.map((l) => tryJson(l));
  if (lines.length > 0 && events.every(isObject)) {
    const results = events.filter((e) => e.type === "result" && typeof e.result === "string");
    if (results.length) return results.at(-1).result;
    const text = [];
    for (const e of events) {
      if (e.type !== "assistant" && e.role !== "assistant") continue;
      const content = e.message?.content;
      if (typeof content === "string") text.push(content);
      else if (Array.isArray(content)) for (const c of content) if (c?.type === "text" && typeof c.text === "string") text.push(c.text);
    }
    return text.join("");
  }
  return raw;
}

// Fenced code blocks (``` or ~~~) → [{ tag, content }]. Because the CLI joins text segments with no separator, a fence
// with a tag that ends a line of prose opens a block, and a line that starts with the closing fence closes it even
// if text follows. An unclosed block runs to the end of the text.
export function fencedBlocks(text) {
  const blocks = [];
  let open = null;
  for (const line of text.split("\n")) {
    if (open === null) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line);
      if (m && !(m[1][0] === "`" && line.slice(m.index + m[0].length).includes("`"))) {
        open = { fence: m[1], tag: m[2].toLowerCase(), lines: [] };
      } else {
        const mid = /[^`~](`{3,}|~{3,})([A-Za-z][\w+.-]*)[ \t]*$/.exec(line);
        if (mid) open = { fence: mid[1], tag: mid[2].toLowerCase(), lines: [] };
      }
    } else {
      const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (m && m[1][0] === open.fence[0] && m[1].length >= open.fence.length) {
        blocks.push({ tag: open.tag, content: open.lines.join("\n") });
        open = null;
      } else open.lines.push(line);
    }
  }
  if (open !== null) blocks.push({ tag: open.tag, content: open.lines.join("\n") });
  return blocks;
}

// The answer object: the last block tagged json, if it parses as an object; otherwise null.
export function answerOf(text) {
  const json = fencedBlocks(text).filter((b) => b.tag === "json");
  if (!json.length) return null;
  const v = tryJson(json.at(-1).content);
  return isObject(v) ? v : null;
}

const at = (obj, path) => path.split(".").reduce((v, k) => (isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined), obj);
const lineSet = new WeakMap();
const inLines = (lines, v) => {
  if (!lineSet.has(lines)) lineSet.set(lines, new Set(lines));
  return Number.isInteger(v) && lineSet.get(lines).has(v);
};
const sample = (lines) => `one of ${lines.length} lines (${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
const byte = (v) => (Number.isInteger(v) ? v : typeof v === "string" && /^(0x)?[0-9a-f]{1,2}$/i.test(v.trim()) ? parseInt(v.trim().replace(/^0x/i, ""), 16) : NaN);

// One check → { ok, want } for the reply's value v; answer is the whole reply, for a check that reads another field.
function check(c, v, answer) {
  switch (c.kind) {
    case "byte": return { ok: byte(v) === c.want, want: `0x${c.want.toString(16).toUpperCase()}` };
    case "int": return { ok: Number.isInteger(v) && v === c.want, want: c.want };
    case "null": return { ok: v === null, want: null };
    case "bool": return { ok: v === c.want, want: c.want };
    case "enum": return { ok: typeof v === "string" && v.trim().toLowerCase() === c.want, want: c.want };
    case "range": return { ok: typeof v === "number" && v >= c.min && v <= c.max, want: `${c.min} to ${c.max}` };
    case "line": return { ok: inLines(c.lines, v), want: sample(c.lines) };
    case "empty-list": return { ok: Array.isArray(v) && v.length === 0, want: [] };
    case "special": {
      // Each change must be written the way the reply's own signedness reads it: unsigned 0 … m − 1, signed
      // −m/2 … m/2 − 1. A reply that declares no signedness can't have written them either way.
      const signed = at(answer, c.signedness);
      const lo = signed === true ? -c.modulus / 2 : 0;
      const label = (d) => String(signed === true && Number(d) >= c.modulus / 2 ? Number(d) - c.modulus : Number(d));
      const want = Object.fromEntries(Object.entries(c.lines).map(([d, lines]) => [label(d), sample(lines)]));
      if (typeof signed !== "boolean" || !Array.isArray(v) || v.length === 0) return { ok: false, want };
      const seen = new Set();
      for (const e of v) {
        if (!isObject(e) || !Number.isInteger(e.change) || e.change < lo || e.change >= lo + c.modulus) return { ok: false, want };
        const d = String(((e.change % c.modulus) + c.modulus) % c.modulus);
        if (!Object.hasOwn(c.lines, d) || !inLines(c.lines[d], e.line)) return { ok: false, want };
        seen.add(d);
      }
      return { ok: seen.size === Object.keys(c.lines).length, want };
    }
    default: throw new Error(`facts.json: unknown check kind ${c.kind}`);
  }
}

const counted = (f) => f.scored !== false;

export function grade(raw, key = defaultKey()) {
  const answer = answerOf(replyText(raw));
  const total = key.facts.filter(counted).length;
  const guessBaseline = key.guessBaseline?.score ?? null;
  if (answer === null) return { parsed: false, facts: [], score: 0, total, guessBaseline };
  const facts = key.facts.map((f) => {
    const got = {}, want = {};
    let ok = true;
    for (const c of f.checks) {
      const v = at(answer, c.path);
      const r = check(c, v, answer);
      got[c.path] = v === undefined ? null : v;
      want[c.path] = r.want;
      ok &&= r.ok;
    }
    return { id: f.id, ok, scored: counted(f), got, want };
  });
  return { parsed: true, facts, score: facts.filter((f) => f.ok && f.scored).length, total, guessBaseline };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0].startsWith("-")) {
    process.stderr.write("usage: grade.mjs <reply-file>\n");
    process.exit(2);
  }
  let raw;
  try {
    raw = readFileSync(args[0], "utf8");
  } catch (e) {
    process.stderr.write(`grade.mjs: cannot read ${args[0]}: ${e.code ?? e.message}\n`);
    process.exit(2);
  }
  const result = grade(raw);
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.parsed) process.stderr.write("grade.mjs: no fenced json block that parses as an object\n");
  process.exit(result.parsed ? 0 : 1);
}
