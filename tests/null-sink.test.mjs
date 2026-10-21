// tools/null-sink creates and removes the mixxx-dev null sink that unattended Mixxx audio goes to (D9).
// `pactl` is a stateful stub on PATH, so these tests never load a real module or touch a real sink.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, symlinkSync, copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "null-sink");
const RANE = "alsa_output.usb-Rane_Rane_ONE_A-00.analog-surround-40";
const MODULE_ID = "536870913";

// State lives in files under $STUB: `loaded` (our module id), `default` (default sink), `inputs` (short
// sink-inputs listing), `foreign` (a mixxx-dev sink someone else loaded), `hijack` (load changes the default),
// `hijack-at` (the Nth `info` changes it), `no-default` (`info` has no Default Sink line), `localized` (`info` is
// German unless LC_ALL=C).
const PACTL = `#!/usr/bin/env bash
echo "pactl $*" >> "$STUB/pactl.log"
s=$STUB
[[ $1 == list && -f $s/fail-$3 ]] && { echo "Connection failure" >&2; exit 1; }
case "$*" in
  set-default-*) exit 99 ;;
  "list short sinks")
    printf '172\\talsa_output.pci-0000_00_1f.3.analog-stereo\\tPipeWire\\ts32le 2ch 48000Hz\\tSUSPENDED\\n'
    printf '779\\t${RANE}\\tPipeWire\\ts32le 4ch 48000Hz\\tSUSPENDED\\n'
    if [[ -f $s/second ]]; then
      [[ -f $s/foreign ]] && printf '901\\tmixxx-dev\\tPipeWire\\tfloat32le 2ch 48000Hz\\tIDLE\\n'
      [[ -f $s/loaded ]] && printf '903\\tmixxx-dev\\tPipeWire\\tfloat32le 2ch 48000Hz\\tIDLE\\n'; true
    elif [[ -f $s/loaded || -f $s/foreign ]]; then printf '901\\tmixxx-dev\\tPipeWire\\tfloat32le 2ch 48000Hz\\tIDLE\\n'; fi ;;
  "list short modules")
    printf '536870912\\tlibpipewire-module-protocol-pulse\\t\\n'
    if [[ -f $s/loaded ]]; then printf '%s\\tmodule-null-sink\\tsink_name=mixxx-dev rate=48000 channels=2 sink_properties="device.description=mixxx-dev object.path=mixxx-dev.monitor"\\n' "$(cat "$s/loaded")"; fi
    if [[ -f $s/foreign ]]; then printf '536870999\\tmodule-null-sink\\tsink_name=mixxx-dev\\n'; fi
    if [[ -f $s/other ]]; then printf '%s\\tmodule-null-sink\\tsink_name=something-else\\n' "$(cat "$s/other")"; fi ;;
  "list short sink-inputs") [[ -f $s/inputs ]] && cat "$s/inputs"; true ;;
  info) n=$(( $(cat "$s/info-calls" 2> /dev/null || echo 0) + 1 )); echo $n > "$s/info-calls"
    [[ -f $s/hijack-at ]] && (( n >= $(cat "$s/hijack-at") )) && echo mixxx-dev > "$s/default"
    echo "Server Name: PulseAudio (on PipeWire 1.5.85)"
    if [[ -f $s/no-default ]]; then true
    elif [[ -f $s/localized && \${LC_ALL:-} != C ]]; then echo "Standard-Ziel: $(cat "$s/default")"
    else echo "Default Sink: $(cat "$s/default")"; fi ;;
  load-module*)
    [[ -f $s/loaded ]] && { echo "already loaded" >&2; exit 1; }
    printf '%s\\n' "$@" > "$s/load-argv"; echo ${MODULE_ID} > "$s/loaded"; echo ${MODULE_ID}
    [[ -f $s/hijack ]] && echo mixxx-dev > "$s/default"; true ;;
  "unload-module ${MODULE_ID}") rm -f "$s/loaded" ;;
  unload-module*) true ;;
  *) echo "pactl stub: unexpected: $*" >&2; exit 98 ;;
esac
`;

// The tools' own env, without anything the caller's shell may export (e.g. MIXXX_DEV_PROFILE).
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(MIXXX_DEV_|NULL_SINK_)/.test(k)));

const LAUNCHERS = {
  stopped: `echo stopped; exit 1`,
  running: `echo "abc running"; exit 0`,
  broken: `exit 127`,
  "says running, exits 1": `echo running; exit 1`,
};

function setup({ state = {}, launcher = "stopped", env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "null-sink-"));
  const bin = join(dir, "bin"), stub = join(dir, "stub"), home = join(dir, "home");
  for (const d of [bin, stub, home]) mkdirSync(d);
  writeFileSync(join(bin, "pactl"), PACTL);
  chmodSync(join(bin, "pactl"), 0o755);
  // Other ways to change the default sink: stubbed so a regression logs and fails instead of running for real.
  for (const tool of ["wpctl", "pw-metadata", "pw-cli", "pw-link"]) {
    writeFileSync(join(bin, tool), `#!/usr/bin/env bash\necho "${tool} $*" >> "$STUB/pactl.log"\nexit 99\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  const devTool = join(bin, "mixxx-dev");
  writeFileSync(devTool, `#!/usr/bin/env bash\necho "mixxx-dev $*" >> "$STUB/pactl.log"\n${LAUNCHERS[launcher]}\n`);
  chmodSync(devTool, 0o755);
  writeFileSync(join(stub, "default"), RANE);
  for (const [k, v] of Object.entries(state)) writeFileSync(join(stub, k), v);
  const profile = join(dir, "profile");
  // run("up") or run("up", { ENV: "override" }): a trailing plain object is extra env, not an argument.
  const run = (...args) => spawnSync(SCRIPT, args.filter((a) => typeof a === "string"), {
    encoding: "utf8",
    env: { ...BASE_ENV, PATH: `${bin}:${process.env.PATH}`, HOME: home, STUB: stub,
      MIXXX_DEV_PROFILE: profile, MIXXX_DEV_LAUNCHER: devTool, NULL_SINK_SETTLE: "0", ...env,
      ...args.find((a) => typeof a === "object") },
  });
  const log = () => (existsSync(join(stub, "pactl.log")) ? readFileSync(join(stub, "pactl.log"), "utf8") : "");
  const moduleFile = join(profile, "null-sink.module");
  return { dir, stub, home, profile, run, log, moduleFile };
}

const loads = (log) => log.split("\n").filter((l) => l.startsWith("pactl load-module")).length;
const unloads = (log) => log.split("\n").filter((l) => l.startsWith("pactl unload-module"));
const noDefaultChange = (log) => assert.doesNotMatch(log, /set-default|wpctl|pw-metadata/);

test("up: loads module-null-sink as mixxx-dev at 48 kHz and records the module id", () => {
  const t = setup();
  const r = t.run("up");
  assert.equal(r.status, 0, r.stderr);
  const load = t.log().split("\n").find((l) => l.startsWith("pactl load-module"));
  assert.match(load, /^pactl load-module module-null-sink /);
  assert.match(load, / sink_name=mixxx-dev( |$)/);
  assert.match(load, / rate=48000( |$)/);
  assert.match(load, / channels=2( |$)/);
  // D18: object.path is the monitor's name, so `pw-record --target mixxx-dev.monitor` finds this sink.
  const argv = readFileSync(join(t.stub, "load-argv"), "utf8").trim().split("\n");
  assert.ok(argv.includes('sink_properties="device.description=mixxx-dev object.path=mixxx-dev.monitor"'),
    JSON.stringify(argv));
  assert.equal(readFileSync(t.moduleFile, "utf8").trim(), MODULE_ID);
  noDefaultChange(t.log());
});

test("up twice loads the module once", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  const r = t.run("up");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(loads(t.log()), 1);
  assert.equal(readFileSync(t.moduleFile, "utf8").trim(), MODULE_ID);
});

test("up does not load a second sink when a mixxx-dev it did not load already exists", () => {
  const t = setup({ state: { foreign: "" } });
  const r = t.run("up");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(loads(t.log()), 0);
  assert.equal(existsSync(t.moduleFile), false);
});

test("up: if the default sink changed, unloads its own module at once and fails", () => {
  const t = setup({ state: { hijack: "" } });
  const r = t.run("up");
  assert.equal(r.status, 1);
  assert.deepEqual(unloads(t.log()), [`pactl unload-module ${MODULE_ID}`]);
  assert.equal(existsSync(t.moduleFile), false);
  noDefaultChange(t.log());
});

test("down unloads only the module id it loaded, then forgets it", () => {
  const t = setup({ state: { other: "536870950" } });
  assert.equal(t.run("up").status, 0);
  const r = t.run("down");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(unloads(t.log()), [`pactl unload-module ${MODULE_ID}`]);
  assert.equal(existsSync(t.moduleFile), false);
  assert.equal(existsSync(join(t.stub, "loaded")), false);
  noDefaultChange(t.log());
});

test("down with no module file unloads nothing, even when a mixxx-dev sink exists", () => {
  const t = setup({ state: { foreign: "" } });
  const r = t.run("down");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(unloads(t.log()), []);
});

test("down does not unload an id that is no longer our null sink", () => {
  const t = setup({ state: { other: "536870950" } });
  mkdirSync(t.profile, { recursive: true });
  writeFileSync(t.moduleFile, "536870950\n"); // the id now belongs to someone else's null sink
  const r = t.run("down");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(unloads(t.log()), []);
  assert.equal(existsSync(t.moduleFile), false);
});

test("down refuses while a stream is on mixxx-dev (PipeWire would move it to the Rane One)", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  writeFileSync(join(t.stub, "inputs"), "77\t901\t88\tPipeWire\tfloat32le 2ch 48000Hz\n");
  const r = t.run("down");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /stream/);
  assert.deepEqual(unloads(t.log()), []);
  assert.equal(existsSync(t.moduleFile), true);
});

test("down ignores streams on other sinks", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  writeFileSync(join(t.stub, "inputs"), "77\t779\t88\tPipeWire\ts32le 4ch 48000Hz\n");
  assert.equal(t.run("down").status, 0);
  assert.deepEqual(unloads(t.log()), [`pactl unload-module ${MODULE_ID}`]);
});

for (const what of ["sink-inputs", "modules", "sinks"]) {
  test(`down: a failing \`pactl list short ${what}\` unloads nothing and keeps the module id`, () => {
    const t = setup();
    assert.equal(t.run("up").status, 0);
    writeFileSync(join(t.stub, `fail-${what}`), "");
    const r = t.run("down");
    assert.notEqual(r.status, 0);
    assert.deepEqual(unloads(t.log()), []);
    assert.equal(readFileSync(t.moduleFile, "utf8").trim(), MODULE_ID);
  });
}

for (const launcher of ["broken", "says running, exits 1"]) {
  test(`down refuses when the launcher's status is not a clean "stopped" (${launcher})`, () => {
    const t = setup({ launcher });
    assert.equal(t.run("up").status, 0);
    assert.equal(t.run("down").status, 1);
    assert.deepEqual(unloads(t.log()), []);
  });
}

test("down refuses when MIXXX_DEV_LAUNCHER names a missing tool", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  const r = t.run("down", { MIXXX_DEV_LAUNCHER: join(t.dir, "nope") });
  assert.equal(r.status, 1);
  assert.deepEqual(unloads(t.log()), []);
});

test("down refuses while a stream is on any sink named mixxx-dev, not just the first", () => {
  // a foreign mixxx-dev at index 901, listed before ours at 903, and a stream on ours
  const t = setup({ state: { foreign: "", second: "", loaded: MODULE_ID,
    inputs: "77\t903\t88\tPipeWire\tfloat32le 2ch 48000Hz\n" } });
  mkdirSync(t.profile, { recursive: true });
  writeFileSync(t.moduleFile, `${MODULE_ID}\n`);
  assert.equal(t.run("status").stdout.trim(), `mixxx-dev ${MODULE_ID}`);
  const r = t.run("down");
  assert.equal(r.status, 1);
  assert.deepEqual(unloads(t.log()), []);
});

test("down refuses (exit 1) and keeps a module file that holds no id", () => {
  const t = setup({ state: { loaded: MODULE_ID } });
  mkdirSync(t.profile, { recursive: true });
  writeFileSync(t.moduleFile, "garbage\n");
  assert.equal(t.run("down").status, 1);
  assert.equal(readFileSync(t.moduleFile, "utf8"), "garbage\n");
  assert.deepEqual(unloads(t.log()), []);
});

for (const v of ["0.5", "-1", "a[$(touch pwned)]", "08", "09", "10000", "99999999999999999999"]) {
  test(`up rejects NULL_SINK_SETTLE=${v} (exit 2) before loading anything`, () => {
    const t = setup({ state: { hijack: "" } });
    const r = t.run("up", { NULL_SINK_SETTLE: v });
    assert.equal(r.status, 2);
    assert.equal(loads(t.log()), 0);
    assert.equal(existsSync(join(t.dir, "pwned")), false);
  });
}

test("up loads nothing when the profile cannot hold the module file", () => {
  const t = setup();
  writeFileSync(t.profile, "a file, not a directory");
  assert.notEqual(t.run("up").status, 0);
  assert.equal(loads(t.log()), 0);
});

test("up leaves no orphan module when writing the id fails after the load", () => {
  const t = setup();
  mkdirSync(t.moduleFile, { recursive: true }); // a directory where the id file goes
  assert.notEqual(t.run("up").status, 0);
  assert.equal(existsSync(join(t.stub, "loaded")), false);
});

test("up refuses (exit 3) a module file that is a symlink into the real profile", () => {
  const t = setup();
  const real = join(t.home, ".var/app/org.mixxx.Mixxx/.mixxx");
  mkdirSync(real, { recursive: true });
  writeFileSync(join(real, "mixxx.cfg"), "[Config]\n");
  mkdirSync(t.profile, { recursive: true });
  symlinkSync(join(real, "mixxx.cfg"), t.moduleFile);
  assert.equal(t.run("up").status, 3);
  assert.equal(readFileSync(join(real, "mixxx.cfg"), "utf8"), "[Config]\n");
  assert.equal(loads(t.log()), 0);
});

test("down refuses while the dev Mixxx is running", () => {
  const t = setup({ launcher: "running" });
  assert.equal(t.run("up").status, 0);
  const r = t.run("down");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Mixxx/);
  assert.deepEqual(unloads(t.log()), []);
});

test("status prints the sink name and our module id", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  const r = t.run("status");
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), `mixxx-dev ${MODULE_ID}`);
});

test("status reports a mixxx-dev it did not load as not ours", () => {
  const r = setup({ state: { foreign: "" } }).run("status");
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), "mixxx-dev (not ours)");
});

test("status: absent, exit 1", () => {
  const r = setup().run("status");
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim(), "absent");
});

test("no invocation ever changes the default sink or source", () => {
  const t = setup();
  for (const a of ["status", "up", "up", "status", "down", "down", "status"]) t.run(a);
  noDefaultChange(t.log());
});

test("usage: bad or missing argument exits 2", () => {
  const t = setup();
  assert.equal(t.run().status, 2);
  assert.equal(t.run("sideways").status, 2);
  assert.equal(t.log(), "");
});

test("refuses (exit 3) a profile inside the real Mixxx profile", () => {
  const t = setup();
  const real = join(t.home, ".var/app/org.mixxx.Mixxx/.mixxx");
  mkdirSync(real, { recursive: true });
  const r = spawnSync(SCRIPT, ["up"], {
    encoding: "utf8",
    env: { ...BASE_ENV, PATH: `${join(t.dir, "bin")}:${process.env.PATH}`, HOME: t.home, STUB: t.stub,
      MIXXX_DEV_PROFILE: join(real, "sub"), NULL_SINK_SETTLE: "0" },
  });
  assert.equal(r.status, 3);
  assert.equal(t.log(), "");
});

// Review findings (M1-06).
test("up watches the default sink for the whole settle time, not only right after the load", () => {
  const t = setup({ state: { "hijack-at": "4" } });
  const r = t.run("up", { NULL_SINK_SETTLE: "1" });
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(unloads(t.log()), [`pactl unload-module ${MODULE_ID}`]);
  assert.equal(existsSync(t.moduleFile), false);
});

test("up refuses before loading when pactl info shows no default sink", () => {
  const t = setup({ state: { "no-default": "" } });
  const r = t.run("up");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /default sink/);
  assert.equal(loads(t.log()), 0);
});

test("up reads pactl in the C locale, so a localized label cannot hide a default-sink change", () => {
  const t = setup({ state: { localized: "", hijack: "" } });
  const r = t.run("up", { LC_ALL: "de_DE.UTF-8", LANG: "de_DE.UTF-8" });
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(unloads(t.log()), [`pactl unload-module ${MODULE_ID}`]);
});

test("down refuses when the default launcher tools/mixxx-dev is missing", () => {
  const t = setup();
  assert.equal(t.run("up").status, 0);
  const tools = join(t.dir, "tools");
  mkdirSync(join(tools, "lib"), { recursive: true });
  copyFileSync(SCRIPT, join(tools, "null-sink"));
  chmodSync(join(tools, "null-sink"), 0o755);
  copyFileSync(join(dirname(SCRIPT), "lib", "profile.sh"), join(tools, "lib", "profile.sh"));
  const env = { ...BASE_ENV, PATH: `${join(t.dir, "bin")}:${process.env.PATH}`, HOME: t.home, STUB: t.stub,
    MIXXX_DEV_PROFILE: t.profile, NULL_SINK_SETTLE: "0" };
  const r = spawnSync(join(tools, "null-sink"), ["down"], { encoding: "utf8", env });
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(unloads(t.log()), []);
});
