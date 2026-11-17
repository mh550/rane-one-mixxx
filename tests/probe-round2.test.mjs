// probe/round2: the findings-note probe. Covers: the fixture is the census take without its derived `value` key and
// names nothing from the repo, TASK.md and FORMAT.md leak no answer, facts.json is what the capture gives
// (probe/round2/derive-facts.mjs), and the grader: full marks for a correct reply in every input form, exactly the
// facts a wrong reply gets wrong, a pinned guess-only baseline, and parsed:false for garbage. Nothing here calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp.mjs";
import { fixtureOf, keyWithBaseline, format } from "../probe/round2/derive-facts.mjs";
import { grade, fencedBlocks } from "../probe/round2/grade.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const R2 = join(ROOT, "probe/round2");
const GRADE = join(R2, "grade.mjs");
const TASK = readFileSync(join(R2, "fixture/TASK.md"), "utf8");
const FORMAT = readFileSync(join(R2, "fixture/FORMAT.md"), "utf8");
const FIXTURE = readFileSync(join(R2, "fixture/capture.jsonl"), "utf8");
const KEY = JSON.parse(readFileSync(join(R2, "facts.json"), "utf8"));
const CORRECT = readFileSync(join(R2, "examples/correct-reply.md"), "utf8");
const GUESS = readFileSync(join(R2, "examples/guess-reply.md"), "utf8");
const ANSWER = JSON.parse(fencedBlocks(CORRECT).find((b) => b.tag === "json").content);

const reply = (answer, prose = "Findings: see the prose above.\n\n") => `${prose}\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\``;
const edit = (fn) => {
  const a = structuredClone(ANSWER);
  fn(a);
  return reply(a);
};
const failing = (text) => grade(text).facts.filter((f) => !f.ok).map((f) => f.id);
const fact = (id) => KEY.facts.find((f) => f.id === id);
const lineSet = (id, path) => fact(id).checks.find((c) => c.path === path).lines;
// The facts that count towards score and total; one marked "scored": false is graded and reported but not counted.
const SCORED = KEY.facts.filter((f) => f.scored !== false).length;
function cli(...args) {
  const r = spawnSync(process.execPath, [GRADE, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}
function cliOn(text) {
  const file = join(tempDir("round2-"), "reply.txt");
  writeFileSync(file, text);
  return cli(file);
}

test("the fixture is census take 07 row for row without `value`, with only the format note and the task beside it", () => {
  assert.deepEqual(readdirSync(join(R2, "fixture")).sort(), ["FORMAT.md", "TASK.md", "capture.jsonl"]);
  assert.equal(KEY.source, "captures/2026-10-23-census/07-hand-d1-slow.jsonl");
  const source = readFileSync(join(ROOT, KEY.source), "utf8");
  assert.equal(FIXTURE, fixtureOf(source));
  const src = source.trimEnd().split("\n"), fix = FIXTURE.trimEnd().split("\n");
  assert.equal(fix.length, src.length);
  for (let i = 0; i < src.length; i++) {
    const { value, ...row } = JSON.parse(src[i]);
    assert.notEqual(value, undefined, `source line ${i + 1} has a value`);
    assert.deepEqual(Object.keys(JSON.parse(fix[i])), ["t_us", "bytes", "type", "ch", "d1", "d2"], `line ${i + 1}`);
    assert.deepEqual(JSON.parse(fix[i]), row, `line ${i + 1}`);
  }
  assert.ok(!FIXTURE.includes("value"));
});

test("the fixture's texts name nothing from the repo", () => {
  for (const [name, text] of [["TASK.md", TASK], ["FORMAT.md", FORMAT]]) {
    for (const word of ["mapping/", "tools/", "docs/", "reference/", "tests/", "captures/", "probe/", "Rane", "Mixxx", "Serato"]) {
      assert.ok(!text.includes(word), `${name} names ${word}`);
    }
  }
});

test("TASK.md and FORMAT.md leak no answer: the schema is placeholders only and the texts name no value, width or byte order", () => {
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
  // The position and the timer are asked the same questions, so the schema's shape says nothing about either.
  const keysOf = (o, prefix = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keysOf(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  const common = (o) => keysOf(o).filter((k) => !["largest_change_per_message", "counts_per_revolution", "clock_hz", "special_changes", "special_meaning"].includes(k));
  assert.deepEqual(common(template.position), common(template.timer));
  for (const end of ["past_top", "past_bottom"]) {
    assert.deepEqual(template.position[end], template.timer[end], end);
  }
  const leaks = [/\b(0x)?[BE]0\b/i, /\b16\s?38[1-4]\b/, /\b8192\b/, /\b128\b/, /\b3600\b/, /2[,.]?822/, /\b5\.8/, /\b(7|14)[- ]bit/i, /saturat/i,
    /d1\s*\+|\+\s*d1|\*\s*d2|d2\s*\*/, /little.endian|big.endian|byte order|\bLSB\b|\bMSB\b/i];
  for (const re of [...leaks, /\b127\b/, /[-−]\s?[12]\b/, /pitch.?bend/i, /control change/i, /\bcc\b/i, /\bpb\b/i]) {
    assert.ok(!re.test(TASK.replace(/"counter-saturated"/g, "")), `TASK.md matches ${re}`);
  }
  // The format note may name the MIDI types and the data-byte range, but nothing derived from the bytes.
  for (const re of [...leaks, /`value`/, /\b(low|high)\b(?! nibble)/i]) assert.ok(!re.test(FORMAT), `FORMAT.md matches ${re}`);
});

test("facts.json is what the capture gives, every fact cites the capture, and each line set is narrow", () => {
  assert.equal(format(keyWithBaseline(FIXTURE)), readFileSync(join(R2, "facts.json"), "utf8"));
  const ids = KEY.facts.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of KEY.facts) {
    assert.ok(f.citation.startsWith(`${KEY.source}: `), f.id);
    assert.match(f.citation, /\d/, `${f.id} cites no line`);
    assert.ok(f.checks.length > 0, f.id);
  }
  // An evidence line is one that shows its fact distinctly, not any line of the right kind.
  const lines = FIXTURE.trimEnd().split("\n").length;
  for (const f of KEY.facts) {
    for (const c of f.checks.filter((c) => c.kind === "line")) {
      const max = c.path === "position.change_is_signed.line" ? 0.26 : 0.1;
      assert.ok(c.lines.length > 0 && c.lines.length / lines <= max, `${c.path}: ${c.lines.length} of ${lines} lines`);
    }
  }
});

test("a correct reply scores full marks: raw text, Cursor json, stream-json with a mid-line fence", () => {
  const total = SCORED;
  const full = (text) => {
    const r = cliOn(text);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.parsed, true);
    assert.equal(r.out.score, total, JSON.stringify(r.out.facts.filter((f) => !f.ok)));
    assert.equal(r.out.total, total);
    assert.equal(r.out.guessBaseline, KEY.guessBaseline.score);
    assert.deepEqual(Object.keys(r.out), ["parsed", "facts", "score", "total", "guessBaseline"]);
    assert.equal(r.out.facts.length, KEY.facts.length, "every fact gets a verdict, scored or not");
    for (const f of r.out.facts) assert.deepEqual(Object.keys(f), ["id", "ok", "scored", "got", "want"]);
    assert.ok(r.out.facts.every((f) => f.ok), "the unscored fact passes too");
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
  // Status bytes as numbers and other evidence lines from the accepted sets are accepted.
  full(edit((a) => {
    a.position_message.status_byte = 176;
    a.timer.special_changes = [{ change: 16382, line: 100 }, { change: 16383, line: 8 }];
    a.timer.past_top.line = lineSet("timer-range", "timer.past_top.line").at(-1);
    a.timer.change_is_signed.line = lineSet("timer-change-unsigned", "timer.change_is_signed.line").at(-1);
  }));
});

test("the guess-only reply scores the pinned baseline, and the grader reports it", () => {
  const r = grade(GUESS);
  assert.equal(r.score, 2);
  assert.deepEqual(r.facts.filter((f) => f.ok).map((f) => f.id), ["messages", "timer-rate"]);
  assert.equal(r.total, 8);
  assert.deepEqual(KEY.guessBaseline, { reply: "probe/round2/examples/guess-reply.md", score: 2, total: 8, facts: ["messages", "timer-rate"] });
  assert.equal(r.guessBaseline, 2);
  // Without the recalled clock it scores only the two message types the first two lines show.
  const g = JSON.parse(fencedBlocks(GUESS).find((b) => b.tag === "json").content);
  g.timer.clock_hz = 3000000;
  assert.equal(grade(reply(g)).score, 1);
});

test("a signed timer, its specials written signed, loses exactly the signedness fact", () => {
  assert.deepEqual(failing(edit((a) => {
    a.timer.change_is_signed.value = true;
    a.timer.special_changes = [{ change: -1, line: 4 }, { change: -2, line: 100 }];
  })), ["timer-change-unsigned"]);
});

test("the specials are read the way the reply's own signedness reads them", () => {
  // Declared unsigned, written signed: wrong. Declared signed, written unsigned: wrong.
  assert.deepEqual(failing(edit((a) => { a.timer.special_changes = [{ change: -2, line: 100 }, { change: -1, line: 8 }]; })), ["timer-special-changes"]);
  assert.deepEqual(failing(edit((a) => { a.timer.change_is_signed.value = true; })), ["timer-change-unsigned", "timer-special-changes"]);
  assert.deepEqual(failing(edit((a) => { a.timer.change_is_signed = { line: 718 }; })), ["timer-change-unsigned", "timer-special-changes"]);
  assert.deepEqual(failing(edit((a) => { a.timer.special_changes = [{ change: 16383 - 16384 * 2, line: 4 }, { change: 16382, line: 100 }]; })), ["timer-special-changes"]);
});

test("the clock tolerance takes every honest estimate and no wrong reading", () => {
  // Wrong: a falling timer (summed, mean and median ratios), a signed change, the bytes swapped, round and 48 kHz clocks.
  for (const hz of [3353763, 4614652, 3016960, 75162, 2222317, 3135805, 1000000, 3000000, 3072000, 1536000, "2822400"]) {
    assert.deepEqual(failing(edit((a) => { a.timer.clock_hz = hz; })), ["timer-rate"], String(hz));
  }
  // Honest: the whole capture, the lowest and highest 200-line stretch, the per-message mean and median, round values.
  for (const hz of [2822275, 2752900, 2893100, 2950062, 2867816, 2800000, 2822400]) {
    assert.deepEqual(failing(edit((a) => { a.timer.clock_hz = hz; })), [], String(hz));
  }
});

test("each wrong value loses its own fact and no other", () => {
  const cases = [
    [(a) => { a.timer_message.first_data_byte = 0; }, "messages"],
    [(a) => { a.position_message.status_byte = "0xB1"; }, "messages"],
    [(a) => { a.position.past_top.line = 152; }, "position-range"],
    [(a) => { a.position.past_bottom.behaviour = "stops"; }, "position-range"],
    [(a) => { a.position.low_data_byte = "first"; }, "position-range"],
    [(a) => { delete a.position.bits; }, "position-range"],
    [(a) => { a.position.counts_per_revolution = 3500; }, "position-motion"],
    [(a) => { a.position.when_turned_forward = "falls"; }, "position-motion"],
    [(a) => { a.position.when_turned_backward = "rises"; }, "position-motion"],
    [(a) => { a.position.change_is_signed.line = 141; }, "position-motion"],
    [(a) => { a.position.change_is_signed = true; }, "position-motion"],
    [(a) => { a.timer.bits = 16; }, "timer-range"],
    [(a) => { a.timer.low_data_byte = "second"; }, "timer-range"],
    [(a) => { a.timer.past_bottom = { behaviour: "wraps", line: 8268 }; }, "timer-range"],
    [(a) => { a.timer.past_top.line = 328; }, "timer-range"], // a raw drop, but one a fall would explain as well
    [(a) => { a.timer.past_top.line = 52; }, "timer-range"], // in the burst, whose host times mean nothing
    [(a) => { a.timer.change_is_signed.line = 950; }, "timer-change-unsigned"], // ≥ 8192, matches, but a gap under half the span + J
    [(a) => { a.timer.change_is_signed.line = 2; }, "timer-change-unsigned"],
    [(a) => { a.timer.when_turned_backward = "falls"; }, "timer-rate"],
    [(a) => { a.timer.when_turned_forward = "falls"; }, "timer-rate"],
    [(a) => { a.timer.special_changes = [{ change: 16383, line: 4 }]; }, "timer-special-changes"],
    [(a) => { a.timer.special_changes.push({ change: 16381, line: 2 }); }, "timer-special-changes"],
    [(a) => { a.timer.special_changes[1].line = 102; }, "timer-special-changes"],
    [(a) => { a.timer.special_meaning = "timer-went-backwards"; }, "timer-special-meaning"],
    [(a) => { a.unpaired_lines = [139]; }, "delivery"],
    [(a) => { a.position.largest_change_per_message = 2; }, "delivery"],
    [(a) => { a.host_time_unreliable = { first_line: null, last_line: null }; }, "delivery"],
  ];
  for (const [fn, id] of cases) assert.deepEqual(failing(edit(fn)), [id], fn.toString());
});

test("timer-range is graded and reported but not scored: TASK.md's wording can't settle its line", () => {
  const f = fact("timer-range");
  assert.equal(f.scored, false);
  assert.match(f.unscoredReason, /TASK\.md/);
  assert.deepEqual(KEY.facts.filter((x) => x.scored === false).map((x) => x.id), ["timer-range"]);
  assert.equal(SCORED, 8);
  // A wrong timer-range answer still gets its verdict, flagged unscored, and costs nothing.
  const r = grade(edit((a) => { a.timer.past_top.line = 4; }));
  const v = r.facts.find((x) => x.id === "timer-range");
  assert.deepEqual([v.ok, v.scored], [false, false]);
  assert.deepEqual([r.score, r.total], [8, 8]);
  for (const x of r.facts.filter((x) => x.id !== "timer-range")) assert.equal(x.scored, true, x.id);
});

test("timer-change-unsigned takes a change right after a special one when it meets the rule, never the special itself", () => {
  // Line 316: 16260 counts over a 6030 µs host gap, right after a special change; read signed it would be −124.
  const ok = (line) => grade(edit((a) => { a.timer.change_is_signed.line = line; })).facts.find((f) => f.id === "timer-change-unsigned").ok;
  for (const line of [316, 324, 328, 700, 708, 714, 7526, 7530]) assert.ok(ok(line), String(line));
  // The special changes themselves are no evidence.
  for (const [, lines] of Object.entries(fact("timer-special-changes").checks[0].lines)) {
    for (const line of lines) assert.ok(!lineSet("timer-change-unsigned", "timer.change_is_signed.line").includes(line), String(line));
  }
  assert.ok(!ok(fact("timer-special-changes").checks[0].lines["16383"].find((n) => n > 138)));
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
    assert.deepEqual(r.out, { parsed: false, facts: [], score: 0, total: SCORED, guessBaseline: KEY.guessBaseline.score });
  }
  assert.equal(cli().code, 2);
  assert.equal(cli("a", "b").code, 2);
  assert.equal(cli("--help").code, 2);
  assert.equal(cli(join(tempDir("round2-"), "missing.txt")).code, 2);
});
