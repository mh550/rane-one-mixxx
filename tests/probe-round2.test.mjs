// probe/round2: the findings-note probe. Covers: the fixture is the census take byte for byte and names nothing
// from the repo, TASK.md leaks no answer, facts.json is what the capture gives (probe/round2/derive-facts.mjs), and
// the grader: full marks for a correct reply in every input form, exactly the facts a wrong reply gets wrong, and
// parsed:false for garbage. Nothing here calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp.mjs";
import { derive, format } from "../probe/round2/derive-facts.mjs";
import { grade, fencedBlocks } from "../probe/round2/grade.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const R2 = join(ROOT, "probe/round2");
const GRADE = join(R2, "grade.mjs");
const TASK = readFileSync(join(R2, "fixture/TASK.md"), "utf8");
const FORMAT = readFileSync(join(R2, "fixture/FORMAT.md"), "utf8");
const KEY = JSON.parse(readFileSync(join(R2, "facts.json"), "utf8"));
const CORRECT = readFileSync(join(R2, "examples/correct-reply.md"), "utf8");
const ANSWER = JSON.parse(fencedBlocks(CORRECT).find((b) => b.tag === "json").content);

const reply = (answer, prose = "Findings: see the prose above.\n\n") => `${prose}\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\``;
const edit = (fn) => {
  const a = structuredClone(ANSWER);
  fn(a);
  return reply(a);
};
const failing = (text) => grade(text).facts.filter((f) => !f.ok).map((f) => f.id);
function cli(...args) {
  const r = spawnSync(process.execPath, [GRADE, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}
function cliOn(text) {
  const file = join(tempDir("round2-"), "reply.txt");
  writeFileSync(file, text);
  return cli(file);
}

test("the fixture is census take 07 byte for byte, with only the format note and the task beside it", () => {
  assert.deepEqual(readdirSync(join(R2, "fixture")).sort(), ["FORMAT.md", "TASK.md", "capture.jsonl"]);
  assert.ok(readFileSync(join(R2, "fixture/capture.jsonl")).equals(readFileSync(join(ROOT, KEY.source))));
  assert.equal(KEY.source, "captures/2026-10-23-census/07-hand-d1-slow.jsonl");
});

test("the fixture's texts name nothing from the repo", () => {
  for (const [name, text] of [["TASK.md", TASK], ["FORMAT.md", FORMAT]]) {
    for (const word of ["mapping/", "tools/", "docs/", "reference/", "tests/", "captures/", "probe/", "Rane", "Mixxx", "Serato"]) {
      assert.ok(!text.includes(word), `${name} names ${word}`);
    }
  }
});

test("TASK.md leaks no answer: its schema is placeholders only and its text names no value, width or message type", () => {
  const blocks = fencedBlocks(TASK).filter((b) => b.tag === "json");
  assert.equal(blocks.length, 1);
  const template = JSON.parse(blocks[0].content);
  const leaves = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, path));
    else if (v !== null && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    else leaves.push([path, v]);
  };
  walk(template, "");
  for (const [path, v] of leaves) assert.match(String(v), /^<[^<>]+>$/, `${path} is not a placeholder`);
  // Every graded path is in the schema, so the model is asked for everything that is graded.
  const paths = new Set(leaves.map(([p]) => p));
  for (const f of KEY.facts) {
    for (const c of f.checks) {
      if (c.kind === "special") assert.ok(paths.has(`${c.path}.change`) && paths.has(`${c.path}.line`), c.path);
      else assert.ok(paths.has(c.path), `${c.path} (${f.id}) is not in TASK.md's schema`);
    }
  }
  for (const re of [/\b(0x)?[BE]0\b/i, /\b16\s?38[1-4]\b/, /\b8192\b/, /\b128\b/, /\b127\b/, /\b3600\b/, /2[,.]?822/, /\b5\.8/,
    /[-−]\s?[12]\b/, /pitch.?bend/i, /control change/i, /\bcc\b/i, /\bpb\b/i, /\b(7|14)[- ]bit/i, /saturat/i]) {
    assert.ok(!re.test(TASK.replace(/"counter-saturated"/g, "")), `TASK.md matches ${re}`);
  }
  for (const re of [/\b(0x)?[BE]0\b/i, /\b16\s?38[1-4]\b/, /2[,.]?822/, /saturat/i]) assert.ok(!re.test(FORMAT), `FORMAT.md matches ${re}`);
});

test("facts.json is what the capture gives, and every fact cites the capture", () => {
  assert.equal(format(derive(readFileSync(join(R2, "fixture/capture.jsonl"), "utf8"))), readFileSync(join(R2, "facts.json"), "utf8"));
  const ids = KEY.facts.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of KEY.facts) {
    assert.ok(f.citation.startsWith(`${KEY.source}: line`) || f.citation.startsWith(`${KEY.source}: `), f.id);
    assert.match(f.citation, /\d/, `${f.id} cites no line`);
    assert.ok(f.checks.length > 0, f.id);
  }
});

test("a correct reply scores full marks: raw text, Cursor json, stream-json with a mid-line fence", () => {
  const total = KEY.facts.length;
  const full = (text) => {
    const r = cliOn(text);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.parsed, true);
    assert.equal(r.out.score, total, JSON.stringify(r.out.facts.filter((f) => !f.ok)));
    assert.equal(r.out.total, total);
    assert.deepEqual(Object.keys(r.out), ["parsed", "facts", "score", "total"]);
    for (const f of r.out.facts) assert.deepEqual(Object.keys(f), ["id", "ok", "got", "want"]);
  };
  full(CORRECT);
  full(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: CORRECT, usage: { outputTokens: 1 } }));
  // stream-json without a result event: the text segments are joined with no separator, so the fence starts mid-line.
  const [prose, rest] = [CORRECT.slice(0, CORRECT.indexOf("```json")).trimEnd(), CORRECT.slice(CORRECT.indexOf("```json"))];
  const events = [
    { type: "system", subtype: "init", model: "stub" },
    { type: "user", message: { role: "user", content: [{ type: "text", text: TASK }] } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: prose }] } },
    { type: "tool_call", subtype: "started", tool_call: { readToolCall: { args: { path: "capture.jsonl" } } } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: rest }] } },
  ];
  const stream = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  assert.ok((prose + rest).includes(".```json"), "the joined text has the fence mid-line");
  full(stream);
  full(stream + JSON.stringify({ type: "result", subtype: "success", result: prose + rest }) + "\n");
  // A closing fence with prose after it on the same line, and an earlier example block, still grade the last one.
  full("Example: ```json\n{\"x\": 1}\n```\n" + CORRECT.replace(/```\s*$/, "```Done."));
  // Status bytes as numbers and the timer's specials written signed (as a signed reading would) are accepted.
  full(edit((a) => {
    a.position_message.status_byte = 176;
    a.timer.special_changes = [{ change: -2, line: 100 }, { change: -1, line: 8 }];
  }));
});

test("a signed timer loses exactly the signedness fact", () => {
  assert.deepEqual(failing(edit((a) => {
    a.timer.change_is_signed.value = true;
    a.timer.special_changes = [{ change: -1, line: 4 }, { change: -2, line: 100 }];
  })), ["timer-change-unsigned"]);
});

test("a wrong clock rate loses exactly the clock fact", () => {
  for (const hz of [3000000, 2800000, 1000000, 2836500, "2822400"]) {
    assert.deepEqual(failing(edit((a) => { a.timer.clock_hz = hz; })), ["timer-clock-hz"], String(hz));
  }
  for (const hz of [2822275, 2820000, 2832873]) assert.deepEqual(failing(edit((a) => { a.timer.clock_hz = hz; })), [], String(hz));
});

test("each wrong value loses its own fact and no other", () => {
  const cases = [
    [(a) => { a.position.past_top.line = 152; }, "position-wraps-top"],
    [(a) => { a.position.past_bottom.behaviour = "stops"; }, "position-wraps-bottom"],
    [(a) => { a.position.counts_per_revolution = 3500; }, "position-counts-per-revolution"],
    [(a) => { a.position.when_turned_forward = "falls"; }, "position-forward-rises"],
    [(a) => { a.timer.special_changes = [{ change: 16383, line: 4 }]; }, "timer-special-changes"],
    [(a) => { a.timer.special_changes.push({ change: 16381, line: 2 }); }, "timer-special-changes"],
    [(a) => { a.timer.special_changes[1].line = 102; }, "timer-special-changes"],
    [(a) => { a.timer.special_meaning = "timer-went-backwards"; }, "timer-special-meaning"],
    [(a) => { a.timer.bits = 16; }, "timer-bits"],
    [(a) => { a.timer_message.first_data_byte = 0; }, "timer-message"],
    [(a) => { a.unpaired_lines = [139]; }, "no-unpaired"],
    [(a) => { a.host_time_unreliable = { first_line: null, last_line: null }; }, "leading-burst"],
    [(a) => { delete a.position.bits; }, "position-bits"],
  ];
  for (const [fn, id] of cases) assert.deepEqual(failing(edit(fn)), [id], fn.toString());
});

test("TASK.md's own template parses and scores nothing", () => {
  const r = grade(TASK);
  assert.equal(r.parsed, true);
  assert.equal(r.score, 0);
});

test("garbage or a broken json block: parsed false, exit 1; bad usage: exit 2", () => {
  for (const text of ["I can't help with that.", "", "```json\n{ \"position\": \n```", "```json\n[1, 2]\n```",
    "```javascript\nexport {};\n```", JSON.stringify({ type: "result", result: "no block here" }), "\u0000\u0001garbage{]"]) {
    const r = cliOn(text);
    assert.equal(r.code, 1, JSON.stringify(text));
    assert.deepEqual(r.out, { parsed: false, facts: [], score: 0, total: KEY.facts.length });
  }
  assert.equal(cli().code, 2);
  assert.equal(cli("a", "b").code, 2);
  assert.equal(cli("--help").code, 2);
  assert.equal(cli(join(tempDir("round2-"), "missing.txt")).code, 2);
});
