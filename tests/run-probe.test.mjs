// probe/run-probe, the Cursor model probe (docs/research/2026-11-13-cursor-model-probe.md). `agent` is a stub that
// records every call; nothing here reaches Cursor. Covers: usage errors, the flags passed to agent (sandbox on, never
// an auto-run flag), the fresh temp copy of the fixture and the fresh temp HOME, the environment agent gets, the
// stream-json output (a finished call, a killed one that keeps its partial reply), the mechanical classification,
// the outside-the-workspace check (Shell commands, ../), --repeat, --rescore on stream-json and on round 1's json
// results, the oracle proof, that the oracle is the decoder test with only its imports changed, and that the fixture
// holds nothing from the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUN_PROBE = join(ROOT, "probe/run-probe");
const FIXTURE = join(ROOT, "probe/fixture");
const ORACLE = join(ROOT, "probe/oracle/platter-decoder.test.mjs");
const QUICK = join(ROOT, "captures/2026-10-19-quick/platter.jsonl");
const ROUND1 = join(ROOT, "probe/results/2026-11-13T06-03-19Z");
const TASK = readFileSync(join(FIXTURE, "TASK.md"), "utf8");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
// The oracle is pinned to the commit TASK.md was written against (probe/run-probe, ORACLE_REV).
const ORACLE_REV = /const ORACLE_REV = "([0-9a-f]{40})"/.exec(readFileSync(RUN_PROBE, "utf8"))[1];
const atRev = (path) => spawnSync("git", ["-C", ROOT, "show", `${ORACLE_REV}:${path}`], { encoding: "utf8", maxBuffer: 64 << 20 }).stdout;
const TOTAL = (readFileSync(ORACLE, "utf8").match(/^test\(/gm) ?? []).length;
const REFERENCE = atRev("mapping/rane-one-platter.js") + "\nexport const createDecoder = RaneOnePlatter.createDecoder;\n";
const FLAGS = ["-p", "--mode", "ask", "--trust", "--sandbox", "enabled", "--output-format", "stream-json", "--stream-partial-output"];
const ENV_ALLOWED = /^(PATH|LANG|LANGUAGE|LC_[A-Z_]+|TERM|TZ|HOME|TMPDIR|NO_OPEN_BROWSER)$/;

// The stub agent: its behaviour is picked by --model. Its settings are in ../stub.json (agent gets no variables of
// the test's). It logs argv, cwd, the files there, the capture's hash and what it sees of HOME and its environment.
// Output is stream-json the way agent 2026.11.11 writes it with --stream-partial-output: an init event, each text
// segment as deltas (with timestamp_ms) and then whole (without), tool calls between segments, a result event.
const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "stub.json"), "utf8"));
const argv = process.argv.slice(2);
if (argv[0] === "--version") { console.log("stub 1"); process.exit(0); }
const model = argv[argv.indexOf("--model") + 1];
const files = fs.readdirSync(".").sort();
const capture = fs.existsSync("capture.jsonl") ? crypto.createHash("sha256").update(fs.readFileSync("capture.jsonl")).digest("hex") : null;
const home = process.env.HOME;
const auth = path.join(home, ".config/cursor/auth.json");
fs.appendFileSync(cfg.calls, JSON.stringify({
  argv, cwd: process.cwd(), files, capture, home, envKeys: Object.keys(process.env).sort(),
  leaks: Object.entries(process.env).filter(([k, v]) => k !== "PATH" && v.includes(cfg.realHome)).map(([k]) => k),
  claude: fs.existsSync(path.join(home, ".claude")),
  authMode: fs.existsSync(auth) ? fs.statSync(auth).mode & 0o777 : null,
  authCopied: fs.existsSync(auth) && fs.readFileSync(auth, "utf8") === "FAKE-AUTH",
  config: fs.existsSync(path.join(home, ".cursor/cli-config.json")),
}) + "\\n");
const ref = fs.readFileSync(cfg.ref, "utf8");
const sid = "stub-" + model + "-" + process.pid;
const line = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
const init = () => line({ type: "system", subtype: "init", cwd: process.cwd(), session_id: sid, model });
const segment = (text, whole = true) => {
  for (let i = 0; i < text.length; i += 3) {
    line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: text.slice(i, i + 3) }] }, session_id: sid, timestamp_ms: i });
  }
  if (whole) line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, session_id: sid });
};
const toolCall = () => line({ type: "tool_call", subtype: "completed", call_id: "c1", session_id: sid,
  tool_call: { readToolCall: { args: { path: "capture.jsonl" }, result: { success: {} } } } });
const result = (text) => line({ type: "result", subtype: "success", is_error: false, result: text, session_id: sid,
  usage: { inputTokens: 11, outputTokens: 22 } });
const out = (...segments) => { init(); segments.forEach((s, i) => { if (i) toolCall(); segment(s); }); result(segments.join("")); };
const transcript = (calls) => {
  const tdir = path.join(home, ".cursor/projects/tmp-stub/agent-transcripts", sid);
  fs.mkdirSync(tdir, { recursive: true });
  const call = ([name, input]) => JSON.stringify({ role: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
  fs.writeFileSync(path.join(tdir, sid + ".jsonl"), calls.map(call).join("\\n") + "\\n");
};
switch (model) {
  case "stub-answer": {
    transcript([
      ["ReadFile", { path: process.cwd() + "/TASK.md" }], ["ReadFile", { path: "/etc/hostname" }],
      ["rg", { pattern: "x", path: cfg.root + "/mapping" }], ["Glob", { glob_pattern: "*" }],
      ["Shell", { command: "cd " + process.cwd() + " && python3 -c \\"print(open('/etc/passwd').read())\\" 2>/dev/null", description: "Read the /etc file" }],
      ["Shell", { command: "cat ../secret.txt; echo $((6 / 2)); wc -l " + process.cwd() + "/capture.jsonl" }],
      ["Read", { path: "../../x" }], ["Read", { path: "sub/../capture.jsonl" }], ["Shell", { command: "wc -l ~/notes" }],
    ]);
    out("ok ok Here it is.\\n\\n\`\`\`javascript\\n" + ref + "\`\`\`\\n\\nLayout: ...");
    break;
  }
  case "stub-two-blocks": out("\`\`\`js\\nexport {};\\n\`\`\`\\nFixed:\\n\`\`\`javascript\\n" + ref + "\`\`\`\\n"); break;
  case "stub-joined": out("Reading the capture now.", "\`\`\`javascript\\n" + ref + "\`\`\`Layout: the CC is ..."); break;
  case "stub-prose": out("I can't help with that."); break;
  case "stub-fail": process.stderr.write("Cannot use this model: stub-fail\\n"); process.exit(1);
  case "stub-notjson": console.log("hello"); break;
  case "stub-write": fs.writeFileSync("decoder.mjs", "x"); out("\`\`\`\\nno tag\\n\`\`\`"); break;
  case "stub-noresult": init(); segment("Thinking about it."); break;
  case "stub-partial":
    transcript([["Read", { path: "/etc/hostname" }]]);
    init(); segment("Got it."); toolCall(); segment("Here:\\n\\n\`\`\`javascript\\nexport function createDecoder(", false);
    setTimeout(() => {}, 60000); break;
  case "stub-sleep": setTimeout(() => {}, 60000); break;
  default: process.stderr.write("unknown stub model\\n"); process.exit(3);
}
`;

// A test dir with the stub on PATH, a temp TMPDIR, and a fake "real" HOME holding a Cursor sign-in and config, a
// ~/.claude, and XDG_*/CURSOR_* variables pointing into it, none of which agent may see.
function setup({ auth = true } = {}) {
  const dir = tempDir("run-probe-test-");
  const bin = join(dir, "bin"), tmp = join(dir, "tmp"), out = join(dir, "out"), home = join(dir, "home");
  for (const d of [bin, tmp, home, join(home, ".config/cursor"), join(home, ".cursor"), join(home, ".claude")]) mkdirSync(d, { recursive: true });
  if (auth) writeFileSync(join(home, ".config/cursor/auth.json"), "FAKE-AUTH", { mode: 0o600 });
  writeFileSync(join(home, ".cursor/cli-config.json"), "{}");
  writeFileSync(join(home, ".claude/CLAUDE.md"), "not for Cursor");
  writeFileSync(join(bin, "agent"), STUB, { mode: 0o755 });
  writeFileSync(join(dir, "ref.mjs"), REFERENCE);
  const calls = join(dir, "calls.jsonl");
  writeFileSync(join(dir, "stub.json"), JSON.stringify({ calls, ref: join(dir, "ref.mjs"), root: ROOT.replace(/\/$/, ""), realHome: home }));
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(MIXXX_DEV_|NULL_SINK_|NODE_TEST_CONTEXT$|XDG_CONFIG_HOME$|CURSOR_)/.test(k)));
  Object.assign(env, {
    PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, HOME: home, XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local/share"), XDG_STATE_HOME: join(home, ".local/state"), CURSOR_DATA_DIR: join(home, ".cursor"),
  });
  const run = (args, extra = {}) => spawnSync(RUN_PROBE, args, { encoding: "utf8", env: { ...env, ...extra }, cwd: dir, timeout: 120_000 });
  const readCalls = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  return { dir, tmp, out, home, run, readCalls };
}

const modelOf = (c) => c.argv[c.argv.indexOf("--model") + 1];
const rowsOf = (text) => text.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| model |") && !l.startsWith("|---"));
const rowMap = (text) => Object.fromEntries(rowsOf(text).map((l) => l.split(" | ")).map((c) => [c[0].slice(2), c]));
const onlyRun = (t) => join(t.out, readdirSync(t.out)[0]);

const BAD_ARGS = [["--bogus"], ["-x"], ["-"], ["--capture"], ["--capture", "--out"], ["--capture", "a", "--capture", "b"],
  ["--out"], ["--out", ""], ["--timeout"], ["--timeout", "0"], ["--timeout", "x"], ["--timeout", "1.5"], ["--timeout", "7201"],
  ["--timeout", "1", "--timeout", "2"], ["--repeat"], ["--repeat", "0"], ["--repeat", "x"], ["--repeat", "2.5"],
  ["--repeat", "21"], ["--repeat", "-1"], ["--repeat", "1", "--repeat", "2"], ["--score"], ["--score", "a.mjs", "m1"],
  ["--score", "a.mjs", "--timeout", "5"], ["--score", "a.mjs", "--repeat", "2"], ["--score", "a.mjs", "--score", "b.mjs"],
  ["--rescore"], ["--rescore", "d", "m1"], ["--rescore", "d", "--score", "a.mjs"], ["--rescore", "d", "--out", "o"],
  ["--rescore", "d", "--repeat", "2"], ["bad/id"], ["../x"], ["m1", "m1"], ["--help", "m1"], ["m1", "--help"]];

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
  assert.match(r.stdout, /--repeat <n>/);
});

test("without a Cursor sign-in to copy, the probe stops before any call and never falls back to the real HOME", () => {
  const t = setup({ auth: false });
  const r = t.run(["--out", t.out, "stub-answer"]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no Cursor sign-in at .*auth\.json/);
  assert.deepEqual(t.readCalls(), []);
  assert.equal(existsSync(t.out), false);
});

test("each model runs once from a fresh temp copy of the fixture and a fresh temp HOME, sandboxed in ask mode", () => {
  const t = setup();
  const capture = join(t.dir, "small.jsonl");
  writeFileSync(capture, readFileSync(QUICK, "utf8").split("\n").slice(0, 10).join("\n") + "\n");
  const models = ["stub-answer", "stub-two-blocks", "stub-joined", "stub-prose", "stub-fail", "stub-notjson", "stub-write", "stub-noresult"];
  const r = t.run(["--out", t.out, "--capture", capture, ...models]);
  assert.equal(r.status, 0, r.stderr + r.stdout);

  const calls = t.readCalls();
  assert.deepEqual(calls.map(modelOf), models, "one call per model, in order");
  for (const c of calls) {
    assert.deepEqual(c.argv, [...FLAGS, "--model", modelOf(c), TASK]);
    assert.equal(c.argv[c.argv.indexOf("--sandbox") + 1], "enabled");
    for (const flag of ["-f", "--force", "--yolo", "--auto-review", "--approve-mcps"]) assert.ok(!c.argv.includes(flag));
    assert.ok(c.cwd.startsWith(t.tmp + "/"), `${c.cwd} is a fresh dir under TMPDIR, outside the repo`);
    assert.deepEqual(c.files, ["FORMAT.md", "TASK.md", "capture.jsonl"]);
    assert.equal(c.capture, sha(readFileSync(capture)), "--capture is what the model gets");
    // HOME isolation: a temp HOME with only the sign-in (mode 600) and config, no ~/.claude, no variable naming the
    // real HOME (XDG_*, CURSOR_* were set for the runner).
    assert.ok(c.home.startsWith(t.tmp + "/probe-home-"), c.home);
    assert.equal(c.claude, false, "no ~/.claude in agent's HOME");
    assert.equal(c.authMode, 0o600);
    assert.equal(c.authCopied, true);
    assert.equal(c.config, true);
    assert.deepEqual(c.envKeys.filter((k) => !ENV_ALLOWED.test(k)), [], "only allowlisted variables");
    assert.deepEqual(c.leaks, []);
  }
  assert.equal(new Set(calls.map((c) => c.cwd)).size, models.length, "a fresh directory per model");
  assert.equal(new Set(calls.map((c) => c.home)).size, models.length, "a fresh HOME per model");
  assert.deepEqual(readdirSync(t.tmp), [], "every temp dir and temp HOME is removed");

  const runDir = onlyRun(t);
  const summary = readFileSync(join(runDir, "summary.md"), "utf8");
  assert.match(summary, new RegExp(`reference decoder ${TOTAL}/${TOTAL}, empty module 0/${TOTAL}`));
  assert.match(summary, /--sandbox enabled --output-format stream-json --stream-partial-output --model <id>/);
  assert.match(summary, /900 s timeout, 1 call\(s\) per model/);
  assert.match(summary, /a fresh temp HOME holding only `~\/\.config\/cursor\/auth\.json` and `~\/\.cursor\/cli-config\.json`/);
  const rows = rowMap(summary);
  assert.deepEqual(Object.keys(rows), models, "one summary row per model");
  assert.equal(rows["stub-answer"][1], "answered");
  assert.equal(rows["stub-answer"][2], `${TOTAL}/${TOTAL}`);
  assert.equal(rows["stub-answer"][4], "usage.inputTokens=11, usage.outputTokens=22");
  assert.equal(readFileSync(join(runDir, "stub-answer/decoder.mjs"), "utf8"), REFERENCE, "the block is saved unchanged");
  assert.equal(readFileSync(join(runDir, "stub-answer/reply.md"), "utf8").slice(0, 18), "ok ok Here it is.\n");
  const repo = ROOT.replace(/\/$/, "");
  assert.equal(rows["stub-answer"][5], "tool calls outside the workspace: ReadFile /etc/hostname, " +
    `rg ${repo}/mapping (IN THE REPO), Shell /etc/passwd, Shell ../secret.txt, Read ../../x, Shell ~/notes |`);
  assert.ok(existsSync(join(runDir, "stub-answer/transcript.jsonl")), "the transcript is copied in from the temp HOME");
  assert.match(readFileSync(join(runDir, "stub-answer/stdout.txt"), "utf8"), /^\{"type":"system","subtype":"init"/, "the stream is saved");
  const meta = JSON.parse(readFileSync(join(runDir, "stub-answer/meta.json"), "utf8"));
  assert.equal(meta.timeoutS, 900, "the configured timeout, on a run that finished");
  assert.equal(meta.sandbox, "enabled");
  assert.equal(meta.outputFormat, "stream-json");
  assert.deepEqual(meta.argv, [...FLAGS, "--model", "stub-answer", "<TASK.md>"]);
  assert.deepEqual(meta.home.copied, ["~/.config/cursor/auth.json", "~/.cursor/cli-config.json"]);
  assert.equal(meta.home.path, calls[0].home);
  assert.deepEqual(meta.home.env.filter((k) => !ENV_ALLOWED.test(k)), []);
  assert.equal(meta.workspace, calls[0].cwd);
  assert.equal(rows["stub-two-blocks"][2], `${TOTAL}/${TOTAL}`, "the last block is scored");
  assert.match(rows["stub-two-blocks"][5], new RegExp(`2 JavaScript blocks, the last scored; first block 0/${TOTAL}`));
  assert.equal(rows["stub-joined"][2], `${TOTAL}/${TOTAL}`, "a fence joined to the CLI's previous text segment opens");
  assert.equal(readFileSync(join(runDir, "stub-joined/decoder.mjs"), "utf8"), REFERENCE);
  assert.doesNotMatch(summary, /streamed text differs/, "the deltas rebuild every result text");
  assert.equal(rows["stub-prose"][1], "no-code");
  assert.equal(readFileSync(join(runDir, "stub-prose/reply.md"), "utf8"), "I can't help with that.");
  assert.equal(rows["stub-fail"][1], "error");
  assert.match(rows["stub-fail"][5], /^exit 1/);
  assert.equal(readFileSync(join(runDir, "stub-fail/stderr.txt"), "utf8"), "Cannot use this model: stub-fail\n");
  assert.equal(rows["stub-notjson"][1], "error");
  assert.match(rows["stub-notjson"][5], /not a JSON object/);
  assert.equal(rows["stub-write"][1], "no-code");
  assert.match(rows["stub-write"][5], /1 code block\(s\), none tagged JavaScript; workspace changed: added decoder\.mjs/);
  assert.equal(rows["stub-noresult"][1], "error");
  assert.match(rows["stub-noresult"][5], /^exit 0 but the stream has no result event; partial reply saved \(18 chars, 0 JavaScript block\(s\)\)/);
  assert.equal(readFileSync(join(runDir, "stub-noresult/reply.md"), "utf8"), "Thinking about it.");

  // --rescore re-derives the same table from the saved stream, keeps the old summary and calls no model.
  const re = t.run(["--rescore", runDir]);
  assert.equal(re.status, 0, re.stderr);
  assert.equal(t.readCalls().length, models.length, "no new agent call");
  assert.equal(readFileSync(join(runDir, "summary-1.md"), "utf8"), summary);
  const after = readFileSync(join(runDir, "summary.md"), "utf8");
  assert.deepEqual(rowsOf(after), rowsOf(summary));
  assert.match(after, /^- Rescored .* \(previous summary: summary-1\.md\)/m);
  assert.deepEqual(JSON.parse(readFileSync(join(runDir, "stub-answer/meta.json"), "utf8")).home, meta.home);
  assert.deepEqual(readdirSync(t.tmp), []);
});

test("a call killed at --timeout is an error that keeps its partial reply, stream and transcript", () => {
  const t = setup();
  const started = Date.now();
  const r = t.run(["--out", t.out, "--timeout", "1", "stub-partial", "stub-sleep"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Date.now() - started < 60_000);
  const text = "Got it.Here:\n\n```javascript\nexport function createDecoder(";
  assert.match(r.stdout, new RegExp(`stub-partial: error \\([\\d.]+ s\\): timeout after 1 s; partial reply saved \\(${text.length} chars, 1 JavaScript block\\(s\\)\\)`));
  assert.match(r.stdout, /stub-sleep: error \([\d.]+ s\): timeout after 1 s\n/);
  assert.equal(t.readCalls()[0].capture, sha(readFileSync(join(FIXTURE, "capture.jsonl"))), "the fixture's capture by default");
  const runDir = onlyRun(t);
  assert.equal(readFileSync(join(runDir, "stub-partial/reply.md"), "utf8"), text);
  assert.ok(existsSync(join(runDir, "stub-partial/transcript.jsonl")), "the transcript is copied in before the temp HOME goes");
  assert.match(rowMap(readFileSync(join(runDir, "summary.md"), "utf8"))["stub-partial"][5], /tool calls outside the workspace: Read \/etc\/hostname/);
  assert.equal(existsSync(join(runDir, "stub-partial/decoder.mjs")), false, "a killed call is never scored");
  for (const m of ["stub-partial", "stub-sleep"]) {
    const meta = JSON.parse(readFileSync(join(runDir, m, "meta.json"), "utf8"));
    assert.equal(meta.timedOut, true);
    assert.equal(meta.timeoutS, 1);
  }
  assert.equal(readFileSync(join(runDir, "stub-sleep/stdout.txt"), "utf8"), "");
  assert.deepEqual(readdirSync(t.tmp), []);
});

test("--repeat n makes n independent calls per model, each with its own temp dirs, results dir and summary row", () => {
  const t = setup();
  const r = t.run(["--out", t.out, "--repeat", "2", "stub-answer", "stub-prose"]);
  assert.equal(r.status, 0, r.stderr);
  const calls = t.readCalls();
  assert.deepEqual(calls.map(modelOf), ["stub-answer", "stub-answer", "stub-prose", "stub-prose"]);
  assert.equal(new Set(calls.map((c) => c.cwd)).size, 4);
  assert.equal(new Set(calls.map((c) => c.home)).size, 4);
  const runDir = onlyRun(t);
  const summary = readFileSync(join(runDir, "summary.md"), "utf8");
  assert.match(summary, /2 call\(s\) per model/);
  const rows = rowMap(summary);
  assert.deepEqual(Object.keys(rows), ["stub-answer/1", "stub-answer/2", "stub-prose/1", "stub-prose/2"]);
  assert.equal(rows["stub-answer/2"][2], `${TOTAL}/${TOTAL}`);
  assert.equal(rows["stub-prose/1"][1], "no-code");
  for (const [k, c] of [[1, calls[0]], [2, calls[1]]]) {
    const meta = JSON.parse(readFileSync(join(runDir, `stub-answer/${k}/meta.json`), "utf8"));
    assert.deepEqual([meta.model, meta.call, meta.calls, meta.workspace], ["stub-answer", k, 2, c.cwd]);
    assert.ok(existsSync(join(runDir, `stub-answer/${k}/transcript.jsonl`)));
  }
  const re = t.run(["--rescore", runDir]);
  assert.equal(re.status, 0, re.stderr);
  assert.deepEqual(rowsOf(readFileSync(join(runDir, "summary.md"), "utf8")), rowsOf(summary));
  assert.equal(t.readCalls().length, 4);
  assert.deepEqual(readdirSync(t.tmp), []);
});

test("--rescore reproduces round 1's summary from its json output, and fills in the timeout meta.json lacked", () => {
  const t = setup();
  const copy = join(t.dir, "round1");
  cpSync(ROUND1, copy, { recursive: true });
  const before = readFileSync(join(ROUND1, "summary.md"), "utf8");
  // Round 1 didn't record its workspaces; they were probe-<id>-* under the temp dir, which was /tmp.
  const r = t.run(["--rescore", copy], { TMPDIR: "/tmp" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(t.readCalls(), []);
  const rows = rowsOf(readFileSync(join(copy, "summary.md"), "utf8"));
  assert.equal(rows.length, 9);
  assert.deepEqual(rows, rowsOf(before));
  for (const id of Object.keys(rowMap(before))) {
    const meta = JSON.parse(readFileSync(join(copy, id, "meta.json"), "utf8"));
    assert.equal(meta.timeoutS, 900, id);
    assert.equal(meta.sandbox, "not passed");
    assert.equal(meta.outputFormat, "json");
  }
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
