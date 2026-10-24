// tools/platter-run-all runs every platter take of the 2026-10-23 census through tools/platter-run's core run with
// the deck and --expected tools/lib/platter-run-all.mjs lists, one summary line per take (M5-08).
// Spec: docs/plans/2026-10-24-M5-truth.md, Questions row 6 and Tool changes; the table is the analysis document's
// § Platter runs (docs/research/2026-10-24-census-analysis.md).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, copyFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TAKES, CENSUS_DIR } from "../tools/lib/platter-run-all.mjs";
import { parseRunArgs } from "../tools/lib/platter-run-cli.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "platter-run-all");
const RUN = join(ROOT, "tools", "platter-run");
const dir = mkdtempSync(join(tmpdir(), "platter-run-all-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const json = spawnSync(TOOL, ["--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
const sums = json.stdout.trim().split("\n").map((l) => JSON.parse(l));

test("TAKES lists the platter takes 07-15, 17-21, 23-26 and 29-34 (not 16, 22), each on its own deck", () => {
  const want = [7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 23, 24, 25, 26, 29, 30, 31, 32, 33, 34];
  assert.deepEqual(TAKES.map((t) => Number(t.file.slice(0, 2))), want);
  const files = new Set(readdirSync(join(ROOT, CENSUS_DIR)));
  for (const { file, args } of TAKES) {
    assert.ok(files.has(file), file);
    const opts = parseRunArgs(args);
    assert.equal(opts.error, undefined, `${file}: ${args.join(" ")}`);
    assert.equal(opts.file, null, `${file}: no file in the arguments`);
    // The deck is the file name's (d1/d2); 25 and 26 have no deck in the name and are deck 1's (Play ch 1, strip).
    const named = /-d([12])[-.]/.exec(file);
    assert.equal(opts.deck, named ? Number(named[1]) : 1, file);
    assert.equal(args[0], "--deck", `${file}: --deck given`);
  }
});

test("tools/platter-run-all: every take runs with 0 control flips under 20 ms, and the last line says so", () => {
  const r = spawnSync(TOOL, [], { encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, TAKES.length + 1);
  TAKES.forEach(({ file, args }, i) => {
    assert.ok(lines[i].startsWith(`${file.slice(0, 2)} ${args.join(" ")} | glitches 0 | to platter `), lines[i]);
  });
  assert.equal(lines.at(-1), `${TAKES.length} takes: 0 control flips under 20 ms`);
});

test("tools/platter-run-all --json: one object per take, the same as tools/platter-run <take> <args> --json gives", () => {
  assert.equal(json.status, 0, json.stderr);
  assert.equal(sums.length, TAKES.length);
  for (const s of sums) assert.deepEqual(s.glitches, [], s.file);
  // Three takes re-run alone: a reversed one, a fader one and a hand one.
  for (const n of ["15", "24", "29"]) {
    const s = sums.find((x) => x.file.startsWith(n));
    const r = spawnSync(RUN, [join(ROOT, CENSUS_DIR, s.file), ...s.args, "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, r.stderr);
    const changes = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    const states = changes.filter((c) => c.kind === "state").map((c) => [Math.round(c.t_us / 1000) / 1000, c.state]);
    assert.deepEqual(s.states.map((x) => [x.t_s, x.state]), states, s.file);
    const presses = changes.filter((c) => c.kind === "press").map((c) => Math.round(c.t_us / 1000) / 1000);
    assert.deepEqual(s.presses, presses, s.file);
    const text = spawnSync(RUN, [join(ROOT, CENSUS_DIR, s.file), ...s.args], { encoding: "utf8", maxBuffer: 1 << 26 });
    assert.match(text.stdout, /^control flips under 20 ms: 0$/m, s.file);
    assert.match(text.stdout, new RegExp(`^decoder: ${s.decoder.samples} samples, ${s.decoder.timerErrors} timer unwrap ` +
      `errors, ${s.decoder.untrustedTimers} untrusted, `, "m"), s.file);
  }
});

test("tools/platter-run-all counts takeovers: 23 none (the fader followed 35 ms late), 24 five (deck 2's slow-end sag)", () => {
  const by = (n) => sums.find((x) => x.file.startsWith(n));
  assert.equal(by("23").toPlatter, 0);
  assert.equal(by("24").toPlatter, 5);
  assert.equal(by("10").toPlatter, 0, "five taps move nothing");
  assert.equal(by("15").toPlatter, 1, "the start backlog only");
});

test("tools/platter-run-all --dir: a missing take exits 1 naming it; bad arguments exit 2 with the usage", () => {
  copyFileSync(join(ROOT, CENSUS_DIR, "07-hand-d1-slow.jsonl"), join(dir, "07-hand-d1-slow.jsonl"));
  const r = spawnSync(TOOL, ["--dir", dir], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /08-hand-d1-fast\.jsonl/);
  assert.equal(r.stdout, "");
  for (const args of [["--dir"], ["--bogus"], ["x"], ["--json", "--json"]]) {
    const u = spawnSync(TOOL, args, { encoding: "utf8" });
    assert.equal(u.status, 2, `${args}: ${u.stderr}`);
    assert.match(u.stderr, /^usage: tools\/platter-run-all /m);
    assert.equal(u.stdout, "");
  }
});

test("tools/platter-run-all --help names the takes, the line format and the exit codes", () => {
  const r = spawnSync(TOOL, ["--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /07-15, 17-21, 23-26, 29-34; 16 and 22 are not data/);
  assert.match(r.stdout, /glitches: control flips that flip back within 20 ms/);
  assert.match(r.stdout, /^Exit: 0 run · 1 a take missing or unreadable · 2 usage$/m);
  assert.ok(readFileSync(TOOL, "utf8").includes("tools/lib/platter-run-all.mjs"));
});
