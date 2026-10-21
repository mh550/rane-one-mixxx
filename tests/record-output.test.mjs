// tools/record-output records the mixxx-dev null sink's monitor with pw-record (D18). `pw-record` and `pactl` are
// stubs on PATH, so these tests never open a real stream or read the real sink list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readWav, writeWav } from "../tools/lib/wav.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "tools", "record-output");
const WAV_LIB = join(ROOT, "tools", "lib", "wav.mjs");

// The stub logs its argv as one JSON line to $STUB/pw-record.log, then acts on $STUB_MODE:
// ok (the frames --sample-count asks for, exit 1 like the real pw-record 1.6.8), header (a header-only WAV, as
// when the target isn't found), short (one frame less), mono, rate44 (44.1 kHz), float (float32), hang (never exits),
// stubborn (never exits and ignores SIGTERM).
const PW_RECORD = `#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
import { encodeWav } from ${JSON.stringify(WAV_LIB)};
const argv = process.argv.slice(2);
appendFileSync(process.env.STUB + "/pw-record.log", JSON.stringify(argv) + "\\n");
writeFileSync(process.env.STUB + "/pw-record.pid", String(process.pid));
const file = argv.at(-1);
const n = Number(argv[argv.indexOf("--sample-count") + 1]);
const mode = process.env.STUB_MODE ?? "ok";
const wav = (frames, { sampleRate = 48000, format = "pcm32", count = 2 } = {}) =>
  writeFileSync(file, encodeWav({ sampleRate, format, channels: Array.from({ length: count }, () => new Float64Array(frames)) }));
if (mode === "stubborn") process.on("SIGTERM", () => {});
if (mode === "hang" || mode === "stubborn") setInterval(() => {}, 1000);
else {
  if (mode === "ok") wav(n);
  else if (mode === "header") wav(0);
  else if (mode === "short") wav(n - 1);
  else if (mode === "mono") wav(n, { count: 1 });
  else if (mode === "rate44") wav(n, { sampleRate: 44100 });
  else if (mode === "float") wav(n, { format: "float32" });
  process.exit(1);
}
`;

// `pactl -f json list sinks` prints $STUB/sinks.json, `… source-outputs` $STUB/source-outputs.json (default []);
// anything else is logged as forbidden and fails.
const PACTL = `#!/usr/bin/env bash
if [[ "$*" == "-f json list sinks" ]]; then echo "pactl $*" >> "$STUB/pactl.log"; cat "$STUB/sinks.json"; exit 0; fi
if [[ "$*" == "-f json list source-outputs" ]]; then echo "pactl $*" >> "$STUB/pactl.log"
  cat "$STUB/source-outputs.json" 2> /dev/null || echo "[]"; exit 0; fi
echo "pactl $*" >> "$STUB/forbidden.log"; exit 99
`;
const NULL_FACTORY = "support.null-audio-sink";
// tools/null-sink gives its sink the object.path <name>.monitor (D18); `path` overrides it, null leaves it out.
const sinkJson = (name, factory, path = factory === NULL_FACTORY ? `${name}.monitor` : null) =>
  ({ index: 1, name, driver: "PipeWire", properties: { "factory.name": factory, ...(path && { "object.path": path }) } });
const SINKS = [
  sinkJson("alsa_output.pci-0000_00_1f.3.analog-stereo", "api.alsa.pcm.sink"),
  sinkJson("alsa_output.usb-Rane_Rane_ONE_A-00.analog-surround-40", "api.alsa.pcm.sink"),
  sinkJson("mixxx-dev", NULL_FACTORY), sinkJson("other", NULL_FACTORY), sinkJson("realcard", "api.alsa.pcm.sink"),
  { index: 2, name: "virt-eq", driver: "PipeWire", properties: { "media.class": "Audio/Sink" } },
];

function setup({ absent = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "record-output-"));
  const bin = join(dir, "bin"), stub = join(dir, "stub"), out = join(dir, "out");
  for (const d of [bin, stub, out]) mkdirSync(d);
  writeFileSync(join(bin, "pw-record"), PW_RECORD, { mode: 0o755 });
  writeFileSync(join(bin, "pactl"), PACTL, { mode: 0o755 });
  writeFileSync(join(stub, "sinks.json"), JSON.stringify(absent ? SINKS.filter((x) => x.name !== "mixxx-dev") : SINKS));
  // Anything that could play, link or change a default: logged and failed, so a regression shows.
  for (const tool of ["pw-play", "pw-cat", "pw-link", "pw-metadata", "wpctl", "paplay", "aplay"]) {
    writeFileSync(join(bin, tool), `#!/usr/bin/env bash\necho "${tool} $*" >> "$STUB/forbidden.log"\nexit 99\n`, { mode: 0o755 });
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RECORD_OUTPUT_|STUB)/.test(k)));
  Object.assign(env, { PATH: `${bin}:${process.env.PATH}`, STUB: stub });
  const run = (args, extraEnv = {}) =>
    spawnSync(SCRIPT, args, { encoding: "utf8", env: { ...env, ...extraEnv }, cwd: dir, timeout: 20000 });
  const log = (name) => {
    const p = join(stub, `${name}.log`);
    return existsSync(p) ? readFileSync(p, "utf8").trim().split("\n") : [];
  };
  const calls = () => log("pw-record").map((l) => JSON.parse(l));
  return { dir, out, stub, run, log, calls, done: () => rmSync(dir, { recursive: true, force: true }) };
}

// True when `want` appears in `argv` as one contiguous run.
function hasRun(argv, want) {
  return argv.some((_, i) => want.every((w, j) => argv[i + j] === w));
}

test("the default records mixxx-dev.monitor: the sink's monitor at 48000 Hz, s32, 2 ch, for --seconds of frames", () => {
  const t = setup();
  try {
    const file = join(t.out, "out.wav");
    const r = t.run(["--seconds", "3", file]);
    assert.equal(r.status, 0, r.stderr);
    const [argv] = t.calls();
    assert.equal(t.calls().length, 1);
    // D18: WirePlumber finds mixxx-dev.monitor as the sink's object.path; stream.capture.sink records its monitor.
    assert.ok(hasRun(argv, ["--target", "mixxx-dev.monitor", "--rate", "48000", "--format", "s32", "--channels", "2"]),
      JSON.stringify(argv));
    assert.ok(hasRun(argv, ["-P", "stream.capture.sink=true"]), JSON.stringify(argv));
    assert.ok(hasRun(argv, ["--sample-count", "144000"]), JSON.stringify(argv));
    assert.ok(hasRun(argv, ["-P", "node.dont-fallback=true"]), JSON.stringify(argv));
    // A move (pavucontrol, metadata) could otherwise relink it to the Rane One's capture mid-recording.
    assert.ok(hasRun(argv, ["-P", "node.dont-move=true"]), JSON.stringify(argv));
    assert.equal(argv.filter((a) => a === "--target").length, 1);
    // pw-record writes a temp file next to the output, renamed into place once it checks out.
    assert.equal(dirname(argv.at(-1)), t.out);
    assert.notEqual(argv.at(-1), file);
    const wav = readWav(file);
    assert.equal(wav.sampleRate, 48000);
    assert.equal(wav.channels.length, 2);
    assert.equal(wav.format, "pcm32");
    assert.equal(wav.channels[0].length, 144000);
    assert.deepEqual(readdirSync(t.out), ["out.wav"]);
    assert.match(r.stdout, /mixxx-dev\.monitor/);
    assert.match(r.stdout, /144000 frames/);
    assert.match(r.stdout, /peak -inf dBFS/);
    assert.deepEqual(t.log("pactl"), ["pactl -f json list sinks", "pactl -f json list source-outputs"]);
    assert.deepEqual(t.log("forbidden"), []);
  } finally {
    t.done();
  }
});

test("--seconds defaults to 10 and may be fractional to the millisecond", () => {
  const t = setup();
  try {
    assert.equal(t.run([join(t.out, "a.wav")]).status, 0);
    assert.equal(t.run(["--seconds", "0.5", join(t.out, "b.wav")]).status, 0);
    const counts = t.calls().map((a) => a[a.indexOf("--sample-count") + 1]);
    assert.deepEqual(counts, ["480000", "24000"]);
  } finally {
    t.done();
  }
});

test("--target overrides the monitor with another null sink's", () => {
  const t = setup({ absent: true });
  try {
    const r = t.run(["--seconds", "1", "--target", "other.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 0, r.stderr);
    const [argv] = t.calls();
    assert.ok(hasRun(argv, ["--target", "other.monitor", "--rate", "48000"]), JSON.stringify(argv));
    assert.match(r.stdout, /other\.monitor/);
  } finally {
    t.done();
  }
});

for (const target of [
  "alsa_output.usb-Rane_Rane_ONE_A-00.analog-surround-40.monitor", "my-RANE.monitor", "rane.monitor",
  "alsa_input.pci-0000_00_1f.3.analog-stereo.monitor", "alsa_output.pci-0000_00_1f.3.analog-stereo.monitor",
  "mixxx-dev", "mixxx-dev.monitor.x", ".monitor", "0", "-1",
  // pw-record's "auto" (the default sink's monitor), object serials and object paths (the One's card id is ONE).
  "auto.monitor", "AUTO.monitor", "57.monitor", "0.monitor", "alsa:acp:ONE:0:playback.monitor", "@DEFAULT_SINK@.monitor",
  "bluez_output.00_11_22_33_44_55.1.monitor", "a b.monitor", "-x.monitor",
]) {
  test(`--target ${target} is refused with exit 3 before anything runs`, () => {
    const t = setup();
    try {
      const r = t.run(["--seconds", "1", "--target", target, join(t.out, "x.wav")]);
      assert.equal(r.status, 3, r.stderr);
      assert.match(r.stderr, /refused/);
      assert.equal(r.stdout, "");
      assert.deepEqual(t.calls(), []);
      assert.deepEqual(t.log("pactl"), []);
      assert.deepEqual(readdirSync(t.out), []);
    } finally {
      t.done();
    }
  });
}

test("a sink that isn't a null sink is refused with exit 3 after the read-only sink list", () => {
  const t = setup();
  try {
    const r = t.run(["--seconds", "1", "--target", "realcard.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /refused: realcard is not a null sink \(api\.alsa\.pcm\.sink\)/);
    assert.deepEqual(t.calls(), []);
    assert.deepEqual(t.log("pactl"), ["pactl -f json list sinks"]);
  } finally {
    t.done();
  }
});

test("a sink without a factory.name (a filter or loopback) is refused with exit 3", () => {
  const t = setup();
  try {
    const r = t.run(["--seconds", "1", "--target", "virt-eq.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /refused: virt-eq is not a null sink \(no factory\.name\)/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("two sinks by the same name are refused with exit 3", () => {
  const t = setup();
  try {
    writeFileSync(join(t.stub, "sinks.json"), JSON.stringify([...SINKS, sinkJson("other", "api.alsa.pcm.sink")]));
    const r = t.run(["--seconds", "1", "--target", "other.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /refused: 2 sinks are named other/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("a mixxx-dev made before D18 (no object.path) exits 1, says to re-create it, and records nothing", () => {
  const t = setup();
  try {
    writeFileSync(join(t.stub, "sinks.json"), JSON.stringify([
      ...SINKS.filter((x) => x.name !== "mixxx-dev"), sinkJson("mixxx-dev", NULL_FACTORY, null)]));
    const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /mixxx-dev has no object\.path mixxx-dev\.monitor.*tools\/null-sink down.*tools\/null-sink up/);
    assert.deepEqual(t.calls(), []);
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    t.done();
  }
});

// WirePlumber links the first sink whose node.name or object.path is the target, so any other match is refused.
for (const [what, other] of [
  ["a real sink with object.path mixxx-dev.monitor", sinkJson("alsa_output.x", "api.alsa.pcm.sink", "mixxx-dev.monitor")],
  ["a sink named mixxx-dev.monitor", sinkJson("mixxx-dev.monitor", "api.alsa.pcm.sink")],
]) {
  test(`${what} besides the null sink is refused with exit 3`, () => {
    const t = setup();
    try {
      writeFileSync(join(t.stub, "sinks.json"), JSON.stringify([...SINKS, other]));
      const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
      assert.equal(r.status, 3, r.stderr);
      assert.match(r.stderr, /refused: 2 sinks answer to mixxx-dev\.monitor/);
      assert.deepEqual(t.calls(), []);
    } finally {
      t.done();
    }
  });
}

// Review: with stream.capture.sink, WirePlumber also matches other capture streams (direction input), and one of
// those may be recording the default source, the Rane One's capture.
for (const key of ["node.name", "object.path"]) {
  test(`a recording stream whose ${key} is mixxx-dev.monitor is refused with exit 3`, () => {
    const t = setup();
    try {
      writeFileSync(join(t.stub, "source-outputs.json"), JSON.stringify([
        { index: 7, source: 50, properties: { "node.name": "arecord", "application.name": "x" } },
        { index: 8, source: 50, properties: { "node.name": "rec", [key]: "mixxx-dev.monitor" } }]));
      const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
      assert.equal(r.status, 3, r.stderr);
      assert.match(r.stderr, /refused: a recording stream \(source-output 8\) answers to mixxx-dev\.monitor/);
      assert.deepEqual(t.calls(), []);
    } finally {
      t.done();
    }
  });
}

test("a source-output list pactl can't give exits 1 before pw-record runs", () => {
  const t = setup();
  try {
    writeFileSync(join(t.stub, "source-outputs.json"), "not json");
    const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /cannot list source-outputs/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("another null sink without the object.path is told how to add it, not to run tools/null-sink", () => {
  const t = setup();
  try {
    writeFileSync(join(t.stub, "sinks.json"), JSON.stringify([...SINKS.filter((x) => x.name !== "other"),
      sinkJson("other", NULL_FACTORY, null)]));
    const r = t.run(["--seconds", "1", "--target", "other.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /other has no object\.path other\.monitor.*object\.path=other\.monitor/);
    assert.doesNotMatch(r.stderr, /tools\/null-sink/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("a null sink that doesn't exist exits 1 before pw-record runs", () => {
  const t = setup();
  try {
    const r = t.run(["--seconds", "1", "--target", "nosuch.monitor", join(t.out, "x.wav")]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no sink named nosuch/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("a missing mixxx-dev sink exits 1, says to run tools/null-sink up, and records nothing", () => {
  const t = setup({ absent: true });
  try {
    const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /tools\/null-sink up/);
    assert.deepEqual(t.calls(), []);
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    t.done();
  }
});

test("a header-only WAV (target not found) exits 1 with the frame count and leaves no file", () => {
  const t = setup();
  try {
    const r = t.run(["--seconds", "3", join(t.out, "x.wav")], { STUB_MODE: "header" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /pw-record recorded 0 of 144000 frames: target not found or not linked\?/);
    assert.equal(r.stdout, "");
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    t.done();
  }
});

for (const [mode, why] of [["short", /recorded 143999 of 144000 frames/], ["mono", /1 ch/], ["rate44", /44100 Hz/],
  ["float", /float32/]]) {
  test(`a recording that isn't ${mode === "short" ? "complete" : "48000 Hz, 2 ch, pcm32"} (${mode}) exits 1 and leaves no file`, () => {
    const t = setup();
    try {
      const r = t.run(["--seconds", "3", join(t.out, "x.wav")], { STUB_MODE: mode });
      assert.equal(r.status, 1);
      assert.match(r.stderr, why);
      assert.deepEqual(readdirSync(t.out), []);
    } finally {
      t.done();
    }
  });
}

test("a pw-record that never exits is killed after --seconds plus the grace and nothing is left behind", () => {
  const t = setup();
  try {
    const started = Date.now();
    const r = t.run(["--seconds", "0.1", join(t.out, "x.wav")], { STUB_MODE: "hang", RECORD_OUTPUT_GRACE_MS: "300" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /pw-record did not finish within 0\.4 s; stopped it/);
    assert.ok(Date.now() - started < 5000);
    const pid = Number(readFileSync(join(t.stub, "pw-record.pid"), "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    t.done();
  }
});

// Review M3 #5: an empty, huge or fractional grace used to time every recording out (0 ms, or setTimeout's 1 ms).
test("RECORD_OUTPUT_GRACE_MS must be whole milliseconds from 0 to 600000; anything else exits 1 before pw-record", () => {
  const t = setup();
  try {
    for (const v of ["", "Infinity", "3000000000", "600001", "1.5", "-1", "x"]) {
      const r = t.run(["--seconds", "0.1", join(t.out, "x.wav")], { RECORD_OUTPUT_GRACE_MS: v });
      assert.equal(r.status, 1, `'${v}'`);
      assert.match(r.stderr, /RECORD_OUTPUT_GRACE_MS must be whole milliseconds from 0 to 600000/, `'${v}'`);
    }
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("an existing output survives a failed recording and is replaced by a good one", () => {
  const t = setup();
  try {
    const file = join(t.out, "x.wav");
    writeWav(file, { sampleRate: 44100, format: "pcm16", channels: [new Float64Array(10)] });
    const before = readFileSync(file);
    assert.equal(t.run(["--seconds", "1", file], { STUB_MODE: "header" }).status, 1);
    assert.deepEqual(readFileSync(file), before);
    assert.equal(t.run(["--seconds", "1", file]).status, 0);
    assert.equal(readWav(file).channels[0].length, 48000);
    assert.deepEqual(readdirSync(t.out), ["x.wav"]);
  } finally {
    t.done();
  }
});

test("SIGTERM to the tool stops a stubborn pw-record (SIGKILL after 1 s) and leaves nothing behind", async () => {
  const t = setup();
  let p;
  try {
    const { spawn } = await import("node:child_process");
    const env = { ...process.env, PATH: `${join(t.dir, "bin")}:${process.env.PATH}`, STUB: t.stub, STUB_MODE: "stubborn" };
    p = spawn(SCRIPT, ["--seconds", "30", join(t.out, "x.wav")], { env, cwd: t.dir, stdio: "ignore" });
    const pidFile = join(t.stub, "pw-record.pid");
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise((res) => setTimeout(res, 50));
    await new Promise((res) => setTimeout(res, 100));
    p.kill("SIGTERM");
    // Bounded, so a tool that never exits fails here instead of hanging the runner.
    const code = await new Promise((res) => {
      p.on("exit", (c) => res(c));
      setTimeout(() => res("still running 5 s after SIGTERM"), 5000).unref();
    });
    assert.equal(code, 1);
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "pw-record outlived the tool");
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    for (const pid of [p?.pid, existsSync(join(t.stub, "pw-record.pid")) && Number(readFileSync(join(t.stub, "pw-record.pid"), "utf8"))]) {
      try {
        if (pid) process.kill(pid, "SIGKILL");
      } catch {}
    }
    t.done();
  }
});

test("an output path that is a directory exits 1 before pw-record runs", () => {
  const t = setup();
  try {
    mkdirSync(join(t.out, "d.wav"));
    const r = t.run(["--seconds", "1", join(t.out, "d.wav")]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /d\.wav is a directory/);
    assert.deepEqual(t.calls(), []);
    assert.deepEqual(readdirSync(t.out), ["d.wav"]);
  } finally {
    t.done();
  }
});

test("an output directory that isn't writable exits 1 before pw-record runs", { skip: process.getuid?.() === 0 }, () => {
  const t = setup();
  try {
    chmodSync(t.out, 0o555);
    const r = t.run(["--seconds", "1", join(t.out, "x.wav")]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /cannot write to/);
    assert.deepEqual(t.calls(), []);
  } finally {
    chmodSync(t.out, 0o755);
    t.done();
  }
});

test("an output directory that doesn't exist exits 1 before pw-record runs", () => {
  const t = setup();
  try {
    const r = t.run(["--seconds", "1", join(t.out, "nope", "x.wav")]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /nope/);
    assert.deepEqual(t.calls(), []);
  } finally {
    t.done();
  }
});

test("without pw-record on PATH it exits 1 and says so", () => {
  const t = setup();
  try {
    rmSync(join(t.dir, "bin", "pw-record"));
    // node runs by its own path, and PATH holds only the stubs plus bash and cat for the pactl stub (the real
    // pw-record is in /usr/bin).
    const sys = join(t.dir, "sys");
    mkdirSync(sys);
    for (const cmd of ["bash", "cat"]) {
      symlinkSync(spawnSync("bash", ["-c", `command -v ${cmd}`], { encoding: "utf8" }).stdout.trim(), join(sys, cmd));
    }
    const r = spawnSync(process.execPath, [SCRIPT, "--seconds", "1", "--target", "other.monitor", join(t.out, "x.wav")],
      { encoding: "utf8", env: { PATH: `${join(t.dir, "bin")}:${sys}`, STUB: t.stub }, cwd: t.dir, timeout: 20000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /cannot run pw-record: spawn pw-record ENOENT/);
    assert.deepEqual(readdirSync(t.out), []);
  } finally {
    t.done();
  }
});
