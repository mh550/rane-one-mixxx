// tools/capture-session walks Michael through spec §6, one tools/capture recording per step. These tests drive it
// with scripted stdin and a `--capture-cmd` stub that takes tools/capture's arguments, so nothing opens a device.
// Sessions go to a temp dir via --captures-dir; `amidi -l` is a stub printing a listing file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, readdirSync, constants } from "node:fs";
import { open } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { STEPS, GROUPS, totals, parseReadme, formatReadme, readmeHeader } from "../tools/lib/capture-session.mjs";
import { localDate } from "../tools/lib/local-date.mjs";
import { readJsonl } from "../tools/lib/jsonl.mjs";

const TOOL = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "capture-session");
const RANE = "IO  hw:2,0,0  Rane ONE MIDI 1";
const LINE = '{"t_us":0,"bytes":"B0065C","type":"cc","ch":1,"d1":6,"d2":92,"value":92}';

// The stub capture: appends its arguments (JSON) to `calls`, refuses an existing --out without --force like
// tools/capture (after setting up its signal handlers, as tools/capture does), writes as many JSONL lines as it has
// been called times, then waits for SIGINT/SIGTERM (exit 0).
// STUB_EXIT=<code> makes call number STUB_EXIT_CALL (default 1) exit with that code at once (after writing its
// file with STUB_EXIT_AFTER_WRITE=1); STUB_LINES=<n> writes n lines instead; STUB_SELF_STOP=1 makes a call with
// --seconds end by itself, like a timed capture. STUB_BAD=1 ends the file with a cut-off line. Each call's pid goes
// to <calls>.pids.
const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const calls = process.env.STUB_CALLS;
fs.appendFileSync(calls, JSON.stringify(args) + "\\n");
fs.appendFileSync(calls + ".pids", process.pid + "\\n");
const n = fs.readFileSync(calls, "utf8").trim().split("\\n").length;
const failNow = process.env.STUB_EXIT && n === Number(process.env.STUB_EXIT_CALL || 1);
if (failNow && !process.env.STUB_EXIT_AFTER_WRITE) process.exit(Number(process.env.STUB_EXIT));
const out = args[args.indexOf("--out") + 1];
const done = () => { console.error("capture: stopped: " + n + " messages (cc " + n + "), dropped 0, 1.5 s"); process.exit(0); };
process.on("SIGINT", done);
process.on("SIGTERM", done);
if (fs.existsSync(out) && !args.includes("--force")) { console.error("capture: exists"); process.exit(1); }
fs.writeFileSync(out, (${JSON.stringify(LINE)} + "\\n").repeat(Number(process.env.STUB_LINES ?? n)) + (process.env.STUB_BAD ? '{"t_us":5,"bytes":"B0' : ""));
if (failNow) process.exit(Number(process.env.STUB_EXIT));
if (process.env.STUB_SELF_STOP && args.includes("--seconds")) setTimeout(done, 50);
setInterval(() => {}, 1000);
`;

function setup({ list = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "capture-session-"));
  const bin = join(dir, "bin"), root = join(dir, "captures");
  mkdirSync(bin);
  const stub = join(bin, "capture-stub");
  writeFileSync(stub, STUB, { mode: 0o755 });
  const listing = join(dir, "amidi-list"), amidiCount = join(dir, "amidi-count");
  writeFileSync(listing, `Dir Device    Name\n${list}\n`);
  // `amidi -l` prints the listing; AMIDI_GONE_AFTER=n drops the Rane row from call n+1 on (it was powered off), and
  // so does a file named "gone" in the test dir.
  writeFileSync(join(bin, "amidi"), `#!/bin/sh
[ "$1" = -l ] || { echo "amidi $*" >> "${join(dir, "amidi-calls")}"; exit 99; }
echo x >> "${amidiCount}"
n=$(wc -l < "${amidiCount}")
if [ -f "${join(dir, "gone")}" ] || { [ -n "$AMIDI_GONE_AFTER" ] && [ "$n" -gt "$AMIDI_GONE_AFTER" ]; }; then grep -v "Rane ONE MIDI 1" "${listing}"; else cat "${listing}"; fi
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_CALLS: join(dir, "calls") };
  const base = ["--captures-dir", root, "--capture-cmd", stub];
  return { dir, root, env, base, calls: () => readLines(join(dir, "calls")).map((l) => JSON.parse(l)) };
}

const readLines = (path) => existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
const sessionDir = (t, label = "census") => join(t.root, `${localDate(new Date())}-${label}`);
const stepLines = (dir) => readLines(join(dir, "README.md")).filter((l) => l.startsWith("- `"));

// Every tool started here is killed when the tests end, so a failing expect can't leave the suite hanging.
const children = new Set();
after(() => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
});
function launch(t, args, env, opts = {}) {
  const child = spawn(TOOL, [...t.base, ...args], { env: { ...t.env, ...env }, stdio: ["pipe", "pipe", "pipe"], ...opts });
  children.add(child);
  const timer = setTimeout(() => child.kill("SIGKILL"), 30000); // a stuck session fails its test instead of hanging
  child.on("close", () => clearTimeout(timer));
  return child;
}

// Runs the tool with all of stdin written at once; resolves with { status, stdout, stderr }.
function run(t, args, input, env = {}) {
  return new Promise((resolve) => {
    const child = launch(t, args, env);
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.end(input.map((l) => l + "\n").join(""));
  });
}

// Runs the tool interactively: `expect(re)` waits for stdout to match (from where the last match ended), `send`
// writes a line. Resolves `done` with { status, signal, stdout, stderr }.
function interact(t, args, env = {}, opts = {}) {
  const child = launch(t, args, env, opts);
  let stdout = "", stderr = "", from = 0;
  const waiters = [];
  const check = () => {
    for (const w of [...waiters]) {
      const m = w.re.exec(stdout.slice(from));
      if (m) {
        from += m.index + m[0].length;
        waiters.splice(waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(m);
      }
    }
  };
  child.stdout.on("data", (d) => { stdout += d; check(); });
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise((resolve) => child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr })));
  return {
    child, done,
    send: (line) => child.stdin.write(line + "\n"),
    expect: (re) => new Promise((resolve, reject) => {
      const w = { re, resolve, timer: setTimeout(() => reject(new Error(`timed out waiting for ${re}; stdout:\n${stdout}\nstderr:\n${stderr}`)), 5000) };
      waiters.push(w);
      check();
    }),
  };
}

// Answers for one recorded step: Enter starts, Enter stops, Enter keeps, then the note.
const take = (note = "") => ["", "", "", note];

test("the steps cover spec §6 in 7 groups, numbered 01.. in the order performed, the main session under 25 min", () => {
  assert.deepEqual(GROUPS.map((g) => g.n), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(STEPS.map((s) => s.nn), STEPS.map((_, i) => String(i + 1).padStart(2, "0")));
  assert.equal(new Set(STEPS.map((s) => s.file)).size, STEPS.length);
  for (const s of STEPS) assert.match(s.file, /^\d\d-[a-z0-9-]+\.jsonl$/);
  // Extras come after every main step, so a session that skips them is still complete through §6.7.
  const firstExtra = STEPS.findIndex((s) => s.extra);
  assert.ok(firstExtra > 0 && STEPS.slice(firstExtra).every((s) => s.extra));
  for (const g of GROUPS) assert.ok(STEPS.some((s) => s.group === g.n && !s.extra), `§6.${g.n} has no main step`);
  const t = totals();
  assert.equal(t.groups.length, 7);
  assert.ok(t.main < 25, `main session is ${t.main} min`);
  assert.equal(t.main, Math.round(STEPS.filter((s) => !s.extra).reduce((a, s) => a + s.minutes, 0) * 100) / 100);
});

test("--list prints the 7 §6 groups with their expected minutes and a total under 25 min, then the extras", () => {
  const t = setup();
  const r = spawnSync(TOOL, ["--list"], { encoding: "utf8", env: t.env });
  assert.equal(r.status, 0, r.stderr);
  const groupLines = r.stdout.split("\n").filter((l) => /^§6\.\d /.test(l));
  assert.equal(groupLines.length, 7);
  for (const [i, g] of GROUPS.entries()) {
    assert.match(groupLines[i], new RegExp(`^§6\\.${g.n} ${g.title.replace(/[+/]/g, "\\$&")} .* (\\d+\\.\\d+) min$`));
  }
  const sum = groupLines.reduce((a, l) => a + Number(/(\d+\.\d+) min$/.exec(l)[1]), 0);
  const total = Number(/^Total .*?(\d+\.\d+) min/m.exec(r.stdout)[1]);
  assert.ok(Math.abs(sum - total) < 0.011, `${sum} vs ${total}`);
  assert.ok(total < 25);
  assert.match(r.stdout, /^Optional extras/m);
  for (const s of STEPS) assert.ok(r.stdout.includes(s.file), s.file);
  assert.equal(existsSync(t.root), false, "--list created the captures dir");
});

test("the platter prompts say to align the tape marks and count ten turns mark to mark; power-on is off, Enter, on", () => {
  const by = (slug) => STEPS.find((s) => s.slug === slug);
  for (const d of ["d1", "d2"]) {
    for (const k of ["slow", "fast", "ten"]) {
      assert.match(by(`hand-${d}-${k}`).prompt, /^Deck \d, motor off\. Before pressing Enter, align the platter's tape mark with the chassis mark\./, k);
    }
    assert.match(by(`hand-${d}-ten`).prompt, /ten full turns.*mark to mark/i);
  }
  const p = by("power-on").prompt;
  assert.match(p, /power the One OFF/i);
  assert.ok(p.indexOf("OFF") < p.indexOf("press Enter") && p.indexOf("press Enter") < p.indexOf("power it ON"), p);
  assert.equal(by("power-on").nn, "01");
});

test("a full scripted session: one file per step, r re-records and overwrites, s skips, one README line per step", async () => {
  const t = setup();
  const redo = STEPS[1], skip = STEPS[2];
  const input = ["fader and knob setup: Stop Time 12 o'clock, torque high"];
  for (const s of STEPS) {
    if (s === redo) input.push("", "", "r", ...take("second take"));
    else if (s === skip) input.push("s", "not today");
    else input.push(...take(`note ${s.nn}`));
  }
  const r = await run(t, [], input);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const dir = sessionDir(t);
  const files = readdirSync(dir).filter((f) => f !== "README.md").sort();
  assert.deepEqual(files, STEPS.filter((s) => s !== skip).map((s) => s.file));
  // Each step called the capture once, the redone one twice; the first take was removed before the second.
  const calls = t.calls();
  assert.equal(calls.length, STEPS.length);
  const outOf = (c) => c[c.indexOf("--out") + 1];
  for (const c of calls) assert.match(outOf(c), /\.jsonl\.part$/, "takes are recorded beside the kept file");
  const redoCalls = calls.filter((c) => outOf(c) === join(dir, redo.file + ".part"));
  assert.equal(redoCalls.length, 2);
  for (const c of calls) assert.equal(c.includes("--force"), false);
  assert.equal(readLines(join(dir, redo.file)).length, 3, "the second take (3rd capture call) is the file");
  // Nothing but tools/capture's own arguments: the port by name, never a device written to.
  for (const c of calls) assert.deepEqual(c.slice(0, 2), ["--port", "Rane ONE MIDI 1"]);
  const power = calls[0];
  assert.deepEqual(power.slice(power.indexOf("--wait"), power.indexOf("--wait") + 2), ["--wait", "60"]);
  assert.deepEqual(power.slice(power.indexOf("--seconds"), power.indexOf("--seconds") + 2), ["--seconds", "10"]);
  for (const s of STEPS.filter((x) => x.seconds && !x.powerOn)) {
    const c = calls.find((x) => outOf(x) === join(dir, s.file + ".part"));
    assert.equal(c[c.indexOf("--seconds") + 1], String(s.seconds), s.file);
  }
  const lines = stepLines(dir);
  assert.equal(lines.length, STEPS.length);
  for (const [i, s] of STEPS.entries()) assert.ok(lines[i].startsWith(`- \`${s.file}\` · §6.${s.group} `), lines[i]);
  assert.match(lines[2], /· skipped · note: not today$/);
  assert.match(lines[1], /· 3 messages, 1\.5 s · note: second take$/);
  assert.match(lines[3], /· 4 messages, 1\.5 s · note: note 04$/);
  const readme = readFileSync(join(dir, "README.md"), "utf8");
  assert.match(readme, /^- Setup: fader and knob setup: Stop Time 12 o'clock, torque high$/m);
  assert.match(readme, /^- Port: Rane ONE MIDI 1 \(not listed by amidi -l at the start\)$/m);
  assert.match(readme, /^- Tool: tools\/capture-session at [0-9a-f]{7,}/m);
  assert.match(r.stdout, /RECORDING: power on now/);
});

test("an existing session is refused without --resume; --resume continues at the first step with no README line", async () => {
  const t = setup();
  const first = await run(t, [], ["setup", ...take("a"), "s", "b"]); // input ends at step 03's prompt
  assert.equal(first.status, 1);
  assert.match(first.stderr, /--resume/);
  const dir = sessionDir(t);
  assert.equal(stepLines(dir).length, 2);
  const before = readFileSync(join(dir, "README.md"), "utf8");

  const refused = await run(t, [], ["setup"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /exists.*--resume/);
  assert.equal(readFileSync(join(dir, "README.md"), "utf8"), before);
  assert.equal(t.calls().length, 1);

  const resumed = await run(t, ["--resume"], [...take("c")]); // no setup prompt: the README already has it
  assert.equal(resumed.status, 1); // input ends again at step 04
  const lines = stepLines(dir);
  assert.equal(lines.length, 3);
  assert.ok(lines[2].startsWith(`- \`${STEPS[2].file}\``));
  assert.match(lines[2], /note: c$/);
  assert.equal(parseReadme(readFileSync(join(dir, "README.md"), "utf8")).header, parseReadme(before).header);
  const calls = t.calls();
  assert.equal(calls.length, 2);
  assert.equal(calls[1][calls[1].indexOf("--out") + 1], join(dir, STEPS[2].file + ".part"));

  const nothing = await run(t, ["--resume", "--label", "other"], []);
  assert.equal(nothing.status, 1);
  assert.match(nothing.stderr, /no session/);
});

test("Ctrl-C while recording keeps the take unreviewed and exits 130; --resume offers that step again", async () => {
  const t = setup();
  const s = interact(t, []);
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/01-power-on/);
  s.send("");
  await s.expect(/RECORDING/);
  s.child.kill("SIGINT");
  const r = await s.done;
  assert.equal(r.status, 130, r.stderr);
  const dir = sessionDir(t);
  assert.equal(readLines(join(dir, STEPS[0].file + ".part")).length, 1, "the take is kept, unreviewed");
  assert.equal(existsSync(join(dir, STEPS[0].file)), false);
  assert.equal(stepLines(dir).length, 0);

  // --resume shows the unreviewed take for review: Enter keeps it, with no new recording.
  const again = await run(t, ["--resume"], ["", "kept"]);
  assert.equal(again.status, 1);
  assert.match(again.stdout, /unreviewed take from before: 1 message/);
  assert.match(stepLines(dir)[0], /^- `01-power-on.jsonl` · .* · 1 message, .* · unreviewed take from an interrupted run · note: kept$/);
  assert.equal(t.calls().length, 1);
  assert.equal(readLines(join(dir, STEPS[0].file)).length, 1);
  assert.equal(existsSync(join(dir, STEPS[0].file + ".part")), false);
});

test("--resume with a damaged unreviewed take sets it aside as .damaged and records the step again (M2 review #2)", async () => {
  const t = setup();
  const s = interact(t, []);
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/RECORDING 01-power-on/);
  s.child.kill("SIGINT");
  assert.equal((await s.done).status, 130);
  const dir = sessionDir(t);
  const part = join(dir, STEPS[0].file + ".part");
  appendFileSync(part, '{"t_us":5,"bytes":"B0'); // cut off: a power loss while it was written
  const damaged = readFileSync(part, "utf8");

  // Enter starts the new take, Enter stops it, Enter keeps it, then its note.
  const r = await run(t, ["--resume"], ["", "", "", "new"]);
  assert.match(r.stdout, /take from before is damaged \(.*01-power-on\.jsonl\.part:2: .*\)/);
  assert.equal(readFileSync(part + ".damaged", "utf8"), damaged, "set aside as it was");
  assert.equal(t.calls().length, 2);
  assert.equal(readJsonl(join(dir, STEPS[0].file)).length, 2);
  assert.match(stepLines(dir)[0], /^- `01-power-on.jsonl` · .* · 2 messages, .* · note: new$/);
});

test("a take that isn't valid JSONL is set aside, never kept (M2 review #2)", async () => {
  const t = setup();
  // Enter starts, Enter stops; the take is damaged, so s skips the step.
  const r = await run(t, [], ["setup", "", "", "s", "skipped it"], { STUB_BAD: "1" });
  const dir = sessionDir(t);
  assert.match(r.stdout, /The take is damaged \(.*01-power-on\.jsonl\.part:2: .*\)/);
  assert.equal(existsSync(join(dir, STEPS[0].file)), false);
  assert.equal(existsSync(join(dir, STEPS[0].file + ".part")), false);
  assert.ok(existsSync(join(dir, STEPS[0].file + ".part.damaged")));
  assert.match(stepLines(dir)[0], /^- `01-power-on.jsonl` · .*skipped · note: skipped it$/);
});

test("SIGTERM or SIGHUP to the session alone stops its capture and keeps the take, exit 128+n (M2 review #3)", async () => {
  for (const [sig, code] of [["SIGTERM", 143], ["SIGHUP", 129]]) {
    const t = setup();
    const s = interact(t, []);
    await s.expect(/Setup note/);
    s.send("setup");
    await s.expect(/Enter starts/);
    s.send("");
    await s.expect(/RECORDING 01-power-on/);
    // The stub is running (and its handlers are set) once its output exists.
    for (const t0 = Date.now(); !existsSync(join(sessionDir(t), STEPS[0].file + ".part")); await sleep(10)) {
      assert.ok(Date.now() - t0 < 5000, "the capture never started");
    }
    const pid = Number(readLines(t.env.STUB_CALLS + ".pids")[0]);
    assert.ok(pid > 0);
    s.child.kill(sig);
    const r = await s.done;
    let alive = true;
    for (const t0 = Date.now(); alive && Date.now() - t0 < 2000; await sleep(20)) {
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
      }
    }
    if (alive) process.kill(pid, "SIGKILL");
    assert.equal(alive, false, `${sig}: the capture outlived the session`);
    assert.equal(r.status, code, `${sig}: ${r.stderr}`);
    assert.equal(readLines(join(sessionDir(t), STEPS[0].file + ".part")).length, 1, `${sig}: the take is kept, unreviewed`);
  }
});

test("a timed capture that ends by itself rings the bell and goes straight to review", async () => {
  const t = setup();
  const s = interact(t, [], { STUB_SELF_STOP: "1" });
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/01-power-on/);
  s.send("");
  await s.expect(/\x07.*time's up/);
  await s.expect(/Enter keeps/);
  s.send("");
  await s.expect(/[Nn]ote/);
  s.send("self");
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  const r = await s.done;
  assert.equal(r.status, 1);
  assert.match(stepLines(sessionDir(t))[0], /· 1 message, 1\.5 s · note: self$/);
});

// A capture that fails at once: the answers go in one at a time, since a line typed while it "records" stops it.
async function failOnce(t, code) {
  const s = interact(t, [], { STUB_EXIT: String(code) });
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/Enter tries again, s skips this step:/);
  return s;
}

test("a busy port (capture exit 5) says to close Mixxx and offers the step again", async () => {
  const t = setup();
  const s = await failOnce(t, 5);
  s.send("");
  await s.expect(/RECORDING/);
  for (const line of ["", "", "ok"]) s.send(line); // stop, keep, note
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  const r = await s.done;
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /busy: close Mixxx/);
  assert.equal(t.calls().length, 2);
  assert.match(stepLines(sessionDir(t))[0], /note: ok$/);
});

test("no port (capture exit 4) asks about power and the USB cable; s then skips the step", async () => {
  const t = setup();
  const s = await failOnce(t, 4);
  s.send("s");
  await s.expect(/Note for the README/);
  s.send("");
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  const r = await s.done;
  assert.match(r.stdout, /USB cable/);
  assert.match(stepLines(sessionDir(t))[0], /· skipped · note: -$/);
});

test("a capture that fails after recording something can be kept as a partial take with k", async () => {
  const t = setup();
  const s = interact(t, [], { STUB_EXIT: "1", STUB_EXIT_AFTER_WRITE: "1" });
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/k keeps the partial take \(1 message\)/);
  s.send("k");
  await s.expect(/Note for the README/);
  s.send("usb glitch");
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  await s.done;
  const dir = sessionDir(t);
  assert.match(stepLines(dir)[0], /· 1 message, .* · partial: capture exit 1 · note: usb glitch$/);
  assert.equal(readLines(join(dir, STEPS[0].file)).length, 1);
});

test("r keeps nothing of the rejected take, and a take with no messages needs k to be kept", async () => {
  const t = setup();
  // Enter at the keep question is refused for an empty take; k keeps it.
  const r = await run(t, [], ["setup", "", "", "", "k", "empty"], { STUB_LINES: "0" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /nothing came in/);
  assert.match(r.stdout, /k keeps it anyway, r re-records it/);
  assert.match(stepLines(sessionDir(t))[0], /· 0 messages, .* · note: empty$/);
});

test("power-on in a standby that keeps the port: it asks to unplug USB and records once the port is gone", async () => {
  const t = setup({ list: RANE });
  const s = interact(t, [], { CAPTURE_SESSION_VANISH_S: "0.3" });
  await s.expect(/Setup note/);
  s.send("setup");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/still there/);
  await s.expect(/standby.*\n.*unplug its USB cable/i);
  writeFileSync(join(t.dir, "gone"), "");
  await s.expect(/RECORDING: power on now \(or plug the USB cable back in\)/);
  await s.expect(/waiting up to 60 s for the port/);
  for (const line of ["", "", "standby"]) s.send(line);
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  await s.done;
  assert.ok(t.calls()[0].includes("--wait"), "the recording waits for the port to come back");
  assert.match(stepLines(sessionDir(t))[0], /port stayed listed .* after power-off · note: standby$/);
});

test("power-on whose port never goes away fails the attempt and offers it again", async () => {
  const t = setup({ list: RANE });
  const r = await run(t, [], ["setup", "", "s", ""], { CAPTURE_SESSION_VANISH_S: "0.2" });
  assert.match(r.stdout, /never went away/);
  assert.match(r.stdout, /Enter tries again, s skips this step/);
  assert.equal(t.calls().length, 0, "nothing recorded while the port was still there");
  assert.match(stepLines(sessionDir(t))[0], /· skipped ·/);
});

test("--resume after midnight finds the newest session with that label", async () => {
  const t = setup();
  const old = join(t.root, "2000-01-01-census");
  mkdirSync(old, { recursive: true });
  const header = readmeHeader({ name: "2000-01-01-census", date: "2000-01-01", sha: "abc1234", source: "Device: x", setup: "s" });
  writeFileSync(join(old, "README.md"), formatReadme(header, new Map()));
  mkdirSync(join(t.root, "1999-12-31-census"));
  mkdirSync(join(t.root, "2000-01-02-other"));
  const r = await run(t, ["--resume"], []);
  assert.match(r.stdout, /Session .*2000-01-01-census/);
  assert.equal(existsSync(sessionDir(t)), false, "no new session for today");
});

test("README lines for files no longer in the step list are kept, after the known ones", () => {
  const header = readmeHeader({ name: "n", date: "d", sha: "s", source: "Device: x", setup: "" });
  const lines = new Map([["99-old-step.jsonl", "- `99-old-step.jsonl` · §6.2 Old · skipped · note: -"], [STEPS[0].file, "- `01-power-on.jsonl` · x"]]);
  const back = parseReadme(formatReadme(header, lines));
  assert.deepEqual([...back.lines.keys()], [STEPS[0].file, "99-old-step.jsonl"]);
  assert.equal(back.header, header);
});

test("Ctrl-C at the setup question records nothing and says so", async () => {
  const t = setup();
  const s = interact(t, []);
  await s.expect(/Setup note/);
  s.child.kill("SIGINT");
  const r = await s.done;
  assert.equal(r.status, 130);
  assert.match(r.stderr, /nothing was recorded/);
  assert.equal(existsSync(sessionDir(t)), false);
});

test("power-on with the port still listed waits for it to vanish before RECORDING, and records the port in README", async () => {
  // amidi call 1 is the README header, call 2 the check after Enter; from call 3 the One is off.
  const t = setup({ list: RANE });
  const r = await run(t, [], ["setup", ...take("x")], { AMIDI_GONE_AFTER: "2" });
  assert.match(r.stdout, /still there: is it off\? Wait for RECORDING before powering on[\s\S]*RECORDING: power on now/);
  assert.match(readFileSync(join(sessionDir(t), "README.md"), "utf8"), /^- Port: Rane ONE MIDI 1 = hw:2,0,0$/m);
  const c = t.calls()[0];
  assert.ok(c.includes("--wait"), "it waits for the port to come back");
});

test("--device records from that path and needs no amidi", async () => {
  const t = setup();
  const r = await run(t, ["--device", "/tmp/fake-dev"], ["setup", ...take()]);
  assert.equal(r.status, 1);
  const c = t.calls()[0];
  assert.deepEqual(c.slice(0, 2), ["--device", "/tmp/fake-dev"]);
  assert.equal(c.includes("--wait"), false);
  assert.match(readFileSync(join(sessionDir(t), "README.md"), "utf8"), /^- Device: \/tmp\/fake-dev$/m);
  assert.equal(existsSync(join(t.dir, "amidi-count")), false);
});

test("--label names the session dir <YYYY-MM-DD>-<label>; the date is local", async () => {
  assert.equal(localDate(new Date(2026, 9, 21, 23, 59)), "2026-10-21");
  assert.equal(localDate(new Date(2026, 0, 2, 0, 1)), "2026-01-02");
  const t = setup();
  await run(t, ["--label", "night-2"], ["setup"]);
  assert.equal(existsSync(sessionDir(t, "night-2")), true);
});

test("--help documents the keys, the options and that nothing is sent", () => {
  const r = spawnSync(TOOL, ["--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  for (const w of ["--label", "--resume", "--list", "--port", "--device", "--capture-cmd", "Enter", " r ", " s ", "Ctrl-C", "nothing is sent"]) {
    assert.ok(r.stdout.includes(w), w);
  }
});

test("with the real tools/capture on --device <fifo>: the step's file holds what came in, the README its count", async () => {
  const t = setup();
  t.base = ["--captures-dir", t.root]; // no --capture-cmd: tools/capture itself
  const dev = join(t.dir, "dev");
  assert.equal(spawnSync("mkfifo", [dev]).status, 0);
  const s = interact(t, ["--device", dev]);
  await s.expect(/Setup note/);
  s.send("fifo");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/RECORDING 01-power-on/);
  let fh;
  for (const t0 = Date.now(); !fh; await sleep(10)) {
    try {
      fh = await open(dev, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (err) {
      if (err.code !== "ENXIO" || Date.now() - t0 > 5000) throw err; // ENXIO: the capture has not opened it yet
    }
  }
  await fh.write(Uint8Array.from([0xb0, 0x06, 0x5c, 0xe0, 0x15, 0x3d]));
  await sleep(300);
  s.send(""); // stop
  await s.expect(/2 messages in/);
  s.send("");
  await s.expect(/Note for the README/);
  s.send("real");
  await s.expect(/02-census-mixer/);
  s.child.stdin.end();
  await fh.close();
  const r = await s.done;
  assert.equal(r.status, 1, r.stderr);
  const dir = sessionDir(t);
  assert.deepEqual(readJsonl(join(dir, STEPS[0].file)).map((x) => x.bytes), ["B0065C", "E0153D"]);
  assert.match(stepLines(dir)[0], /^- `01-power-on.jsonl` · §6.1 Power-on dump · 2 messages, \d+\.\d s · note: real$/);
  assert.match(r.stderr, /capture: stopped: 2 messages/);
});

test("a terminal Ctrl-C (SIGINT to the whole process group) with the real tools/capture keeps the take, exit 130", async () => {
  const t = setup();
  t.base = ["--captures-dir", t.root];
  const dev = join(t.dir, "dev");
  assert.equal(spawnSync("mkfifo", [dev]).status, 0);
  const s = interact(t, ["--device", dev], {}, { detached: true }); // its own group, as a terminal's foreground job
  await s.expect(/Setup note/);
  s.send("pg");
  await s.expect(/Enter starts/);
  s.send("");
  await s.expect(/RECORDING 01-power-on/);
  let fh;
  for (const t0 = Date.now(); !fh; await sleep(10)) {
    try {
      fh = await open(dev, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (err) {
      if (err.code !== "ENXIO" || Date.now() - t0 > 5000) throw err;
    }
  }
  await fh.write(Uint8Array.from([0x90, 0x00, 0x7f]));
  await sleep(300);
  process.kill(-s.child.pid, "SIGINT");
  const r = await s.done;
  await fh.close();
  assert.equal(r.status, 130, r.stderr);
  const dir = sessionDir(t);
  assert.deepEqual(readJsonl(join(dir, STEPS[0].file + ".part")).map((x) => x.bytes), ["90007F"]);
  assert.equal(stepLines(dir).length, 0);
});
