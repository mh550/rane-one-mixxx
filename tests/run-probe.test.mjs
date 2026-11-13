// probe/run-probe, the Cursor model probe (docs/research/2026-11-13-cursor-model-probe.md). `agent` is a stub that
// records every call; nothing here reaches Cursor. Covers: usage errors, the flags passed to agent (never an
// auto-run flag), the fresh temp copy of the fixture, the mechanical classification, the oracle proof, that the
// oracle is the decoder test with only its imports changed, and that the fixture holds nothing from the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUN_PROBE = join(ROOT, "probe/run-probe");
const FIXTURE = join(ROOT, "probe/fixture");
const ORACLE = join(ROOT, "probe/oracle/platter-decoder.test.mjs");
const QUICK = join(ROOT, "captures/2026-10-19-quick/platter.jsonl");
const TASK = readFileSync(join(FIXTURE, "TASK.md"), "utf8");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
// The oracle is pinned to the commit TASK.md was written against (probe/run-probe, ORACLE_REV).
const ORACLE_REV = /const ORACLE_REV = "([0-9a-f]{40})"/.exec(readFileSync(RUN_PROBE, "utf8"))[1];
const atRev = (path) => spawnSync("git", ["-C", ROOT, "show", `${ORACLE_REV}:${path}`], { encoding: "utf8", maxBuffer: 64 << 20 }).stdout;
const TOTAL = (readFileSync(ORACLE, "utf8").match(/^test\(/gm) ?? []).length;
const REFERENCE = atRev("mapping/rane-one-platter.js") + "\nexport const createDecoder = RaneOnePlatter.createDecoder;\n";

// The stub agent: its behaviour is picked by --model. It logs argv, cwd, the files there and the capture's hash.
const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const crypto = require("node:crypto");
const argv = process.argv.slice(2);
if (argv[0] === "--version") { console.log("stub 1"); process.exit(0); }
const model = argv[argv.indexOf("--model") + 1];
const files = fs.readdirSync(".").sort();
const capture = fs.existsSync("capture.jsonl") ? crypto.createHash("sha256").update(fs.readFileSync("capture.jsonl")).digest("hex") : null;
fs.appendFileSync(process.env.STUB_CALLS, JSON.stringify({ argv, cwd: process.cwd(), files, capture }) + "\\n");
const ref = fs.readFileSync(process.env.STUB_REF, "utf8");
const out = (result) => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result,
  usage: { inputTokens: 11, outputTokens: 22 } }));
switch (model) {
  case "stub-answer": {
    const sid = "stub-session-1";
    const tdir = require("node:path").join(process.env.HOME, ".cursor/projects/tmp-stub/agent-transcripts", sid);
    fs.mkdirSync(tdir, { recursive: true });
    const call = (name, input) => JSON.stringify({ role: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
    fs.writeFileSync(require("node:path").join(tdir, sid + ".jsonl"), [
      call("ReadFile", { path: process.cwd() + "/TASK.md" }), call("ReadFile", { path: "/etc/hostname" }),
      call("rg", { pattern: "x", path: process.env.STUB_ROOT + "/mapping" }), call("Glob", { glob_pattern: "*" }),
    ].join("\\n") + "\\n");
    console.log(JSON.stringify({ type: "result", is_error: false, session_id: sid, usage: { inputTokens: 11, outputTokens: 22 },
      result: "Here it is.\\n\\n\`\`\`javascript\\n" + ref + "\`\`\`\\n\\nLayout: ..." }));
    break;
  }
  case "stub-two-blocks": out("\`\`\`js\\nexport {};\\n\`\`\`\\nFixed:\\n\`\`\`javascript\\n" + ref + "\`\`\`\\n"); break;
  case "stub-joined": out("Reading the capture now.\`\`\`javascript\\n" + ref + "\`\`\`Layout: the CC is ..."); break;
  case "stub-prose": out("I can't help with that."); break;
  case "stub-fail": process.stderr.write("Cannot use this model: stub-fail\\n"); process.exit(1);
  case "stub-notjson": console.log("hello"); break;
  case "stub-write": fs.writeFileSync("decoder.mjs", "x"); out("\`\`\`\\nno tag\\n\`\`\`"); break;
  case "stub-sleep": setTimeout(() => {}, 60000); break;
  default: process.stderr.write("unknown stub model\\n"); process.exit(3);
}
`;

function setup() {
  const dir = tempDir("run-probe-test-");
  const bin = join(dir, "bin"), tmp = join(dir, "tmp"), out = join(dir, "out"), home = join(dir, "home");
  for (const d of [bin, tmp, home]) mkdirSync(d);
  writeFileSync(join(bin, "agent"), STUB, { mode: 0o755 });
  writeFileSync(join(dir, "ref.mjs"), REFERENCE);
  const calls = join(dir, "calls.jsonl");
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(MIXXX_DEV_|NULL_SINK_|NODE_TEST_CONTEXT$)/.test(k)));
  Object.assign(env, { PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, HOME: home, STUB_CALLS: calls, STUB_REF: join(dir, "ref.mjs"), STUB_ROOT: ROOT.replace(/\/$/, "") });
  const run = (args) => spawnSync(RUN_PROBE, args, { encoding: "utf8", env, cwd: dir, timeout: 120_000 });
  const readCalls = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  return { dir, tmp, out, run, readCalls };
}

const BAD_ARGS = [["--bogus"], ["-x"], ["-"], ["--capture"], ["--capture", "--out"], ["--capture", "a", "--capture", "b"],
  ["--out"], ["--out", ""], ["--timeout"], ["--timeout", "0"], ["--timeout", "x"], ["--timeout", "1.5"], ["--timeout", "7201"],
  ["--timeout", "1", "--timeout", "2"], ["--score"], ["--score", "a.mjs", "m1"], ["--score", "a.mjs", "--timeout", "5"],
  ["--score", "a.mjs", "--score", "b.mjs"], ["--rescore"], ["--rescore", "d", "m1"], ["--rescore", "d", "--score", "a.mjs"],
  ["--rescore", "d", "--out", "o"], ["bad/id"], ["../x"], ["m1", "m1"], ["--help", "m1"], ["m1", "--help"]];

for (const args of BAD_ARGS) {
  test(`run-probe ${JSON.stringify(args)} prints usage and exits 2, calling no agent`, () => {
    const t = setup();
    const r = t.run(args);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^usage: probe\/run-probe( |$)/m, r.stderr);
    assert.equal(r.stdout, "");
    assert.deepEqual(t.readCalls(), []);
    assert.equal(existsSync(t.out), false, "no results directory");
  });
}

test("run-probe --help prints the usage on stdout and exits 0", () => {
  const r = setup().run(["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: probe\/run-probe /);
});

test("each model runs once from a fresh temp copy of the fixture, with ask mode and no auto-run flag", () => {
  const t = setup();
  const capture = join(t.dir, "small.jsonl");
  writeFileSync(capture, readFileSync(QUICK, "utf8").split("\n").slice(0, 10).join("\n") + "\n");
  const models = ["stub-answer", "stub-two-blocks", "stub-joined", "stub-prose", "stub-fail", "stub-notjson", "stub-write"];
  const r = t.run(["--out", t.out, "--capture", capture, ...models]);
  assert.equal(r.status, 0, r.stderr + r.stdout);

  const calls = t.readCalls();
  assert.deepEqual(calls.map((c) => c.argv[c.argv.indexOf("--model") + 1]), models, "one call per model, in order");
  for (const c of calls) {
    const id = c.argv[c.argv.indexOf("--model") + 1];
    assert.deepEqual(c.argv, ["-p", "--mode", "ask", "--trust", "--output-format", "json", "--model", id, TASK]);
    for (const flag of ["-f", "--force", "--yolo", "--auto-review", "--approve-mcps"]) assert.ok(!c.argv.includes(flag));
    assert.ok(c.cwd.startsWith(t.tmp + "/"), `${c.cwd} is a fresh dir under TMPDIR, outside the repo`);
    assert.deepEqual(c.files, ["FORMAT.md", "TASK.md", "capture.jsonl"]);
    assert.equal(c.capture, sha(readFileSync(capture)), "--capture is what the model gets");
  }
  assert.equal(new Set(calls.map((c) => c.cwd)).size, models.length, "a fresh directory per model");
  assert.deepEqual(readdirSync(t.tmp), [], "every temp dir is removed");

  const [stamp] = readdirSync(t.out);
  const runDir = join(t.out, stamp);
  const summary = readFileSync(join(runDir, "summary.md"), "utf8");
  assert.match(summary, new RegExp(`reference decoder ${TOTAL}/${TOTAL}, empty module 0/${TOTAL}`));
  const rows = Object.fromEntries(summary.split("\n").filter((l) => l.startsWith("| stub-"))
    .map((l) => l.split(" | ")).map((c) => [c[0].slice(2), c]));
  assert.deepEqual(Object.keys(rows), models, "one summary row per model");
  assert.equal(rows["stub-answer"][1], "answered");
  assert.equal(rows["stub-answer"][2], `${TOTAL}/${TOTAL}`);
  assert.equal(rows["stub-answer"][4], "usage.inputTokens=11, usage.outputTokens=22");
  assert.equal(readFileSync(join(runDir, "stub-answer/decoder.mjs"), "utf8"), REFERENCE, "the block is saved unchanged");
  assert.equal(rows["stub-answer"][5], `tool calls outside the workspace: ReadFile /etc/hostname, rg ${ROOT.replace(/\/$/, "")}/mapping (IN THE REPO) |`);
  assert.ok(existsSync(join(runDir, "stub-answer/transcript.jsonl")), "the transcript is copied in");
  assert.equal(rows["stub-two-blocks"][2], `${TOTAL}/${TOTAL}`, "the last block is scored");
  assert.match(rows["stub-two-blocks"][5], new RegExp(`2 JavaScript blocks, the last scored; first block 0/${TOTAL}`));
  assert.equal(rows["stub-joined"][2], `${TOTAL}/${TOTAL}`, "a fence joined to the CLI's previous text segment opens");
  assert.equal(readFileSync(join(runDir, "stub-joined/decoder.mjs"), "utf8"), REFERENCE);
  assert.equal(rows["stub-prose"][1], "no-code");
  assert.equal(readFileSync(join(runDir, "stub-prose/reply.md"), "utf8"), "I can't help with that.");
  assert.equal(rows["stub-fail"][1], "error");
  assert.match(rows["stub-fail"][5], /^exit 1/);
  assert.equal(readFileSync(join(runDir, "stub-fail/stderr.txt"), "utf8"), "Cannot use this model: stub-fail\n");
  assert.equal(rows["stub-notjson"][1], "error");
  assert.match(rows["stub-notjson"][5], /not a JSON object/);
  assert.equal(rows["stub-write"][1], "no-code");
  assert.match(rows["stub-write"][5], /1 code block\(s\), none tagged JavaScript; workspace changed: added decoder\.mjs/);

  // --rescore re-derives the same table from the saved output, keeps the old summary and calls no model.
  const rowsOf = (text) => text.split("\n").filter((l) => l.startsWith("| stub-"));
  const re = t.run(["--rescore", runDir]);
  assert.equal(re.status, 0, re.stderr);
  assert.equal(t.readCalls().length, models.length, "no new agent call");
  assert.equal(readFileSync(join(runDir, "summary-1.md"), "utf8"), summary);
  const after = readFileSync(join(runDir, "summary.md"), "utf8");
  assert.deepEqual(rowsOf(after), rowsOf(summary));
  assert.match(after, /^- Rescored .* \(previous summary: summary-1\.md\)/m);
  assert.deepEqual(readdirSync(t.tmp), []);
});

test("a model call that outlives --timeout is killed and classified as an error", () => {
  const t = setup();
  const started = Date.now();
  const r = t.run(["--out", t.out, "--timeout", "1", "stub-sleep"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Date.now() - started < 30_000);
  assert.match(r.stdout, /stub-sleep: error \([\d.]+ s\): timeout after 1 s/);
  assert.equal(t.readCalls()[0].capture, sha(readFileSync(join(FIXTURE, "capture.jsonl"))), "the fixture's capture by default");
  assert.deepEqual(readdirSync(t.tmp), []);
});

test("the oracle passes the repo's decoder at the pinned commit and fails an empty module (--score)", () => {
  assert.ok(TOTAL > 0 && REFERENCE.includes("var RaneOnePlatter"));
  const t = setup();
  writeFileSync(join(t.dir, "empty.mjs"), "");
  const good = t.run(["--score", join(t.dir, "ref.mjs")]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(good.stdout, `oracle: ${TOTAL}/${TOTAL} passed\n`);
  const empty = t.run(["--score", join(t.dir, "empty.mjs")]);
  assert.equal(empty.status, 1);
  assert.equal(empty.stdout, `oracle: 0/${TOTAL} passed\n`);
  assert.deepEqual(t.readCalls(), []);
});

test("model code is scored without write access", () => {
  const t = setup();
  const target = join(t.dir, "written");
  writeFileSync(join(t.dir, "writer.mjs"), `import { writeFileSync } from "node:fs";\n` +
    `try { writeFileSync(${JSON.stringify(target)}, "x"); } catch {}\n${REFERENCE}`);
  const r = t.run(["--score", join(t.dir, "writer.mjs")]);
  assert.equal(r.stdout, `oracle: ${TOTAL}/${TOTAL} passed\n`);
  assert.equal(existsSync(target), false);
});

test("the oracle is tests/platter-decoder.test.mjs at the pinned commit with only its import lines changed", () => {
  const a = atRev("tests/platter-decoder.test.mjs").split("\n");
  const b = readFileSync(ORACLE, "utf8").split("\n");
  assert.equal(a.length, b.length);
  const differ = a.map((line, i) => (line === b[i] ? null : i)).filter((i) => i !== null);
  assert.ok(differ.length > 0 && differ.every((i) => a[i].startsWith("import ") && b[i].startsWith("import ")),
    `lines that differ: ${differ.map((i) => i + 1)}`);
});

test("the fixture holds only the capture, its format note and TASK.md, and names nothing in the repo", () => {
  assert.deepEqual(readdirSync(FIXTURE).sort(), ["FORMAT.md", "TASK.md", "capture.jsonl"]);
  assert.equal(sha(readFileSync(join(FIXTURE, "capture.jsonl"))), sha(readFileSync(QUICK)));
  assert.equal(sha(readFileSync(QUICK)), sha(Buffer.from(atRev("captures/2026-10-19-quick/platter.jsonl"))));
  for (const f of ["TASK.md", "FORMAT.md"]) {
    const text = readFileSync(join(FIXTURE, f), "utf8");
    for (const name of ["mapping/", "tools/", "docs/", "reference/", "tests/", "captures/", "probe/", "Rane", "Mixxx"]) {
      assert.ok(!text.includes(name), `${f} names ${name}`);
    }
  }
});
