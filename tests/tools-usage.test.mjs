// Every tool in tools/ prints its usage (`usage: tools/<name> …`) and exits 2 on bad arguments, before it runs
// anything. Tools are discovered from the directory, so a new tool without cases here fails the suite.
// External commands are stubs that record any call, HOME and the dev profile are temp dirs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, statSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), "..", "tools");
const STUBBED = ["flatpak", "pactl", "aplaymidi", "amidi", "aconnect", "pw-cli", "pw-dump", "aseqdump", "arecordmidi", "pw-record"];

const BAD_ARGS = {
  "analyze-platter": [[], ["a.jsonl", "b.jsonl"], ["--json"], ["a.jsonl", "--phases"], ["a.jsonl", "--phases", "8-2"],
    ["a.jsonl", "--phases", "2-8,"], ["a.jsonl", "--phases", "x"], ["a.jsonl", "--rpm", "0"], ["a.jsonl", "--rpm", "fast"],
    ["a.jsonl", "--top", "0"], ["a.jsonl", "--top", "1.5"], ["a.jsonl", "--json", "--json"],
    ["a.jsonl", "--phases", "1-2", "--phases", "3-4"], ["a.jsonl", "--bogus"], ["-"], ["--help", "a.jsonl"],
    ["a.jsonl", "--deck", "3"], ["a.jsonl", "--deck", "0"], ["a.jsonl", "--deck"], ["a.jsonl", "--deck", "1", "--deck", "1"],
    ["a.jsonl", "--markers", "--markers"], ["a.jsonl", "--period"], ["a.jsonl", "--period", "0"], ["a.jsonl", "--period", "-5"]],
  "capture": [[], ["--out", "x.jsonl"], ["--port", "Rane ONE MIDI 1"], ["--port", "a", "--device", "b", "--out", "x.jsonl"],
    ["--device", "d", "--out", "x.jsonl", "--seconds", "0"], ["--device", "d", "--out", "x.jsonl", "--seconds", "ten"],
    ["--device", "d", "--out", "x.jsonl", "--wait", "-1"], ["--device", "d", "--out"], ["--device", "d", "--out", "x.jsonl", "extra"],
    ["--help", "--port", "a"], ["--reader"], ["--port", "", "--out", "x.jsonl"], ["--device", "d", "--out", "x.jsonl", "--bogus"]],
  "capture-session": [["--label"], ["--label", "Bad Label"], ["--label", "../x"], ["--label", "-x"], ["--list", "--resume"],
    ["--list", "--label", "x"], ["--port", "a", "--device", "b"], ["--resume", "--resume"], ["--captures-dir", ""],
    ["--capture-cmd"], ["--help", "--list"], ["--bogus"], ["extra"]],
  "capture-convert": [[], ["a.mid", "b.mid"], ["a.mid", "--out"], ["a.mid", "--bogus"], ["a.txt"], ["--help", "a.mid"],
    ["a.mid", "--out", "--force"], ["a.mid", "--out", "x.jsonl", "--out", "y.jsonl"]],
  "census": [[], ["--out", "x.csv"], ["a.jsonl", "--force"], ["a.jsonl", "--out"], ["a.jsonl", "--out", "x", "--out", "y"],
    ["--diff"], ["--diff", "m.csv", "a.jsonl", "--comment", "c"], ["--diff", "m.csv", "a.jsonl", "--shift", "16:50"],
    ["a.jsonl", "--shift", "17:50"], ["a.jsonl", "--shift", "1:128"], ["a.jsonl", "--shift", "x"], ["a.jsonl", "--comment", ""],
    ["a.jsonl", "--bogus"], ["--help", "a.jsonl"]],
  "drift": [[], ["a.jsonl"], ["--track-seconds", "100"], ["a.jsonl", "b.jsonl", "--track-seconds", "100"],
    ["a.jsonl", "--track-seconds"], ["a.jsonl", "--track-seconds", "0"], ["a.jsonl", "--track-seconds", "x"],
    ["a.jsonl", "--track-seconds", "1e3"], ["a.jsonl", "--track-seconds", "100", "--track-seconds", "100"],
    ["a.jsonl", "--track-seconds", "100", "--rpm", "0"], ["a.jsonl", "--track-seconds", "100", "--rpm", "fast"],
    ["a.jsonl", "--track-seconds", "100", "--ticks-per-rev", "0"], ["a.jsonl", "--track-seconds", "100", "--ticks-per-rev", "1.5"],
    ["a.jsonl", "--track-seconds", "100", "--deck", "3"], ["a.jsonl", "--track-seconds", "100", "--jump-ms", "0"],
    ["a.jsonl", "--track-seconds", "100", "--smooth-ms", "-1"], ["a.jsonl", "--track-seconds", "100", "--smooth-ms", "x"],
    ["a.jsonl", "--track-seconds", "100", "--csv", "--json"], ["a.jsonl", "--track-seconds", "100", "--csv", "--csv"],
    ["a.jsonl", "--track-seconds", "100", "--bogus"], ["-", "--track-seconds", "100"], ["--help", "a.jsonl"]],
  "install-mapping": [["now"], ["--force"], ["--debug", "now"], ["--debug", "--debug"], ["--debug=1"]],
  "make-test-audio": [[], ["sine"], ["--seconds", "5"], ["tone", "extra"], ["tone", "--seconds"], ["tone", "--seconds", "0"],
    ["tone", "--seconds", "ten"], ["tone", "--seconds", "1e1"], ["tone", "--seconds", "601"], ["tone", "--seconds", "0.00001"],
    ["tone", "--seconds", "1", "--seconds", "2"], ["tone", "--bpm", "120"], ["clicks", "--freq", "440"],
    ["clicks", "--fm-depth", "0.1"], ["clicks", "--fm-rate", "4"], ["tone", "--level-db", "1"], ["tone", "--freq", "24000"],
    ["tone", "--freq", "23990", "--fm-depth", "0.1"], ["tone", "--format", "pcm8"], ["tone", "--channels", "3"],
    ["tone", "--rate", "0"], ["tone", "--rate", "44100.5"], ["tone", "--out"], ["tone", "--out", ""], ["tone", "--out", "--seconds"],
    ["tone", "--fm-rate", "0"], ["tone", "--fm-rate", "201"], ["tone", "--fm-depth", "-1"], ["tone", "--fm-depth", "100"], ["clicks", "--bpm", "0"],
    ["clicks", "--bpm", "1001"], ["tone", "--bogus", "1"], ["tone", "-"], ["--help", "tone"], ["tone", "--help"]],
  "midi-send": [[], ["play", "14:0"], ["send", "14:0", "x.mid"], ["play", "14:0", "-p", "24:0"],
    ["play", "fourteen", "x.mid"], ["play", "14:0", "a.mid", "b.mid"]],
  "fader-sweeps": [[], ["a.jsonl", "b.jsonl"], ["--json"], ["a.jsonl", "--deck", "3"], ["a.jsonl", "--deck"],
    ["a.jsonl", "--deck", "1", "--deck", "1"], ["a.jsonl", "--json", "--json"], ["a.jsonl", "--bogus"], ["-"],
    ["--help", "a.jsonl"]],
  "mixxx-dev": [[], ["restart"], ["start", "now"], ["stop", "x"], ["log", "0"], ["log", "ten"], ["log", "5", "6"]],
  "null-sink": [[], ["sideways"], ["up", "now"], ["--help"]],
  "platter-run": [[], ["a.jsonl", "b.jsonl"], ["--json"], ["a.jsonl", "--expected"], ["a.jsonl", "--expected", "x"],
    ["a.jsonl", "--expected", "2:1,1:0"], ["a.jsonl", "--expected", "1:--1"], ["a.jsonl", "--json", "--json"],
    ["a.jsonl", "--expected", "0:0", "--expected", "1:1"], ["a.jsonl", "--bogus"], ["-"], ["--help", "a.jsonl"],
    ["a.jsonl", "--deck", "3"], ["a.jsonl", "--deck", "x"], ["a.jsonl", "--deck"], ["a.jsonl", "--deck", "2", "--deck", "2"],
    ["a.jsonl", "--expected", "fader:1001"], ["a.jsonl", "--expected", "fader:x"], ["a.jsonl", "--expected", "faders"],
    ["a.jsonl", "--expected", "fader:"], ["a.jsonl", "--expected", "fader", "--expected", "fader"]],
  "platter-run-all": [["--dir"], ["--bogus"], ["extra"], ["--json", "--json"], ["--dir", "a", "--dir", "b"], ["--help", "--json"]],
  "platter-windows": [[], ["a.jsonl", "b.jsonl"], ["--json"], ["a.jsonl", "--deck", "3"], ["a.jsonl", "--deck"],
    ["a.jsonl", "--window-ms", "0"], ["a.jsonl", "--window-ms", "x"], ["a.jsonl", "--window-ms", "600001"],
    ["a.jsonl", "--from", "-1"], ["a.jsonl", "--to", "x"], ["a.jsonl", "--from", "5", "--to", "2"],
    ["a.jsonl", "--from", "5", "--to", "5"], ["a.jsonl", "--cross", ""], ["a.jsonl", "--cross", "0.1,"],
    ["a.jsonl", "--cross", "1e3"], ["a.jsonl", "--json", "--json"], ["a.jsonl", "--from", "1", "--from", "2"],
    ["a.jsonl", "--bogus"], ["-"], ["--help", "a.jsonl"]],
  "record-output": [[], ["a.wav", "b.wav"], ["--seconds", "3"], ["a.wav", "--seconds"], ["a.wav", "--seconds", "0"],
    ["a.wav", "--seconds", "x"], ["a.wav", "--seconds", "-1"], ["a.wav", "--seconds", "1e3"], ["a.wav", "--seconds", "601"],
    ["a.wav", "--seconds", "0.0001"], ["a.wav", "--seconds", "1", "--seconds", "2"], ["a.wav", "--target"],
    ["a.wav", "--target", ""], ["a.wav", "--target", "a.monitor", "--target", "b.monitor"], ["a.txt"], ["a.wav", "--bogus", "1"],
    ["a.wav", "-"], ["--help", "a.wav"]],
  "replay": [[], ["x.jsonl"], ["--dry-run"], ["--dry-run", "a.jsonl", "b.jsonl"], ["--out", "x.mid", "x.jsonl"],
    ["--to-port"], ["--to-port", "", "x.jsonl"], ["--to-port", "Midi Through", "--to-port", "x", "x.jsonl"],
    ["--dry-run", "--from", "ten", "x.jsonl"], ["--dry-run", "--from", "5", "--to", "5", "x.jsonl"],
    ["--dry-run", "--speed", "0", "x.jsonl"], ["--dry-run", "--speed", "-1", "x.jsonl"], ["--dry-run", "--to", "1e3", "x.jsonl"],
    ["--dry-run", "--bogus", "x.jsonl"], ["--help", "x.jsonl"], ["--dry-run", "--out", "--from", "1", "x.jsonl"],
    ["--dry-run", "--force", "x.jsonl"]],
  "synth-platter": [[], ["--script", "a.json"], ["--out", "x.jsonl"], ["--script"], ["--script", "a.json", "--out"],
    ["--script", "a.json", "--out", "--force"], ["--script", "a.json", "--out", "x.jsonl", "--seed", "x"],
    ["--script", "a.json", "--out", "x.jsonl", "--seed", "1.5"], ["--script", "a.json", "--out", "x.jsonl", "--seed", "4294967296"],
    ["--script", "a.json", "--script", "b.json", "--out", "x.jsonl"], ["--script", "a.json", "--out", "x.jsonl", "--force", "--force"],
    ["--script", "a.json", "--out", "x.jsonl", "extra"], ["--script", "a.json", "--out", "x.jsonl", "--bogus", "1"],
    ["--help", "--script", "a.json"]],
  "take-events": [[], ["a.jsonl", "b.jsonl"], ["--json"], ["a.jsonl", "--from"], ["a.jsonl", "--from", "x"],
    ["a.jsonl", "--from", "-1"], ["a.jsonl", "--to", "0"], ["a.jsonl", "--from", "5", "--to", "2"], ["a.jsonl", "--from", "1", "--from", "2"],
    ["a.jsonl", "--no-platter", "--no-platter"], ["a.jsonl", "--bogus"], ["-"], ["--help", "a.jsonl"]],
  "wow-flutter": [[], ["a.wav", "b.wav"], ["--json"], ["a.wav", "--channel"], ["a.wav", "--channel", "-1"],
    ["a.wav", "--channel", "x"], ["a.wav", "--channel", "1.5"], ["a.wav", "--expect-hz", "0"], ["a.wav", "--expect-hz", "1e3"],
    ["a.wav", "--expect-hz", "-1000"], ["a.wav", "--json", "--json"], ["a.wav", "--bogus"], ["a.wav", "-"], ["--help", "a.wav"]],
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "tools-usage-"));
  const bin = join(dir, "bin"), home = join(dir, "home"), calls = join(dir, "calls");
  mkdirSync(bin);
  mkdirSync(home);
  for (const cmd of STUBBED) {
    writeFileSync(join(bin, cmd), `#!/bin/sh\necho "${cmd} $*" >> "${calls}"\nexit 99\n`, { mode: 0o755 });
  }
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(MIXXX_DEV_|NULL_SINK_)/.test(k)));
  Object.assign(env, {
    HOME: home, PATH: `${bin}:${process.env.PATH}`,
    MIXXX_DEV_PROFILE: join(dir, "profile"),
  });
  return { dir, env, calls };
}

const tools = readdirSync(TOOLS).filter((f) => statSync(join(TOOLS, f)).isFile());

test("every tool in tools/ has bad-argument cases here", () => {
  assert.deepEqual(tools.sort(), Object.keys(BAD_ARGS).sort());
});

for (const tool of tools) {
  for (const args of BAD_ARGS[tool] ?? []) {
    test(`${tool} ${JSON.stringify(args)} prints usage and exits 2, running nothing`, () => {
      const t = setup();
      try {
        const r = spawnSync(join(TOOLS, tool), args, { encoding: "utf8", env: t.env, cwd: t.dir });
        assert.equal(r.status, 2, r.stderr);
        assert.match(r.stderr, new RegExp(`^usage: tools/${tool}( |$)`, "m"), r.stderr);
        assert.equal(r.stdout, "");
        assert.equal(existsSync(t.calls), false, "an external command ran");
        assert.equal(existsSync(join(t.dir, "profile")), false, "the dev profile was touched");
      } finally {
        rmSync(t.dir, { recursive: true, force: true });
      }
    });
  }
}
