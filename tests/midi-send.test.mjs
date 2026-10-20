// tools/midi-send is the hardware safety gate: it must refuse the Rane One unless ~/.rane-armed exists.
// The ALSA tools are replaced by stubs on PATH, so these tests never touch real MIDI ports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "midi-send");

const AMIDI_LIST = `Dir Device    Name
IO  hw:2,0,0  Rane ONE MIDI 1
IO  hw:3,0,0  Virtual Raw MIDI 3-0`;
const ACONNECT_OUT = `client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
client 24: 'Rane ONE' [type=kernel,card=2]
    0 'Rane ONE MIDI 1 '`;

// aconnect -l with nothing subscribed, as on Michael's desktop with no Mixxx running.
const ACONNECT_LIST = ACONNECT_OUT;

function stubs({ list = ACONNECT_LIST } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "midi-send-"));
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub("amidi", `if [[ $1 == -l ]]; then cat <<'EOF'\n${AMIDI_LIST}\nEOF\nelse echo "SENT amidi $*"; fi`);
  const listing = list === null ? "exit 1" : `cat <<'EOF'\n${list}\nEOF`;
  stub("aconnect", `if [[ $1 == -l ]]; then\n${listing}\nelse cat <<'EOF'\n${ACONNECT_OUT}\nEOF\nfi`);
  stub("aplaymidi", `echo "SENT aplaymidi $*"`);
  return dir;
}

// HOME is the stub dir, so "armed" means <stub dir>/.rane-armed exists; the real ~/.rane-armed is never consulted.
function run(args, { armed = false, list, env = {} } = {}) {
  const dir = stubs({ list });
  if (armed) writeFileSync(join(dir, ".rane-armed"), "");
  return spawnSync(SCRIPT, args, {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOME: dir, ...env },
  });
}

test("raw: refuses the Rane One when not armed", () => {
  const r = run(["raw", "hw:2,0,0", "F0", "F7"]);
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("raw: sends to the Rane One when armed", () => {
  const r = run(["raw", "hw:2,0,0", "B0", "43", "7F"], { armed: true });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT amidi -p hw:2,0,0 -S B0 43 7F/);
});

test("raw: sends to a virtual port without arming", () => {
  const r = run(["raw", "hw:3,0,0", "90", "01", "7F"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT amidi/);
});

test("raw: refuses an unknown device", () => {
  const r = run(["raw", "hw:9,0,0", "90", "01", "7F"], { armed: true });
  assert.equal(r.status, 4);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: refuses the Rane One's seq client when not armed", () => {
  const r = run(["play", "24:0", "x.mid"]);
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: sends to Midi Through without arming", () => {
  const r = run(["play", "14:0", "x.mid"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT aplaymidi -p 14:0 -- x.mid/);
});

test("play: rejects a destination that is not client:port", () => {
  const r = run(["play", "Rane ONE", "x.mid"], { armed: true });
  assert.equal(r.status, 2);
});

test("usage: too few arguments", () => {
  assert.equal(run(["raw", "hw:2,0,0"]).status, 2);
});

// Gate hardening (M1 plan, Mapping skeleton): Midi Through forwards whatever it receives to every port subscribed
// to it, so a stray subscription would carry a replay to the controller. Real `aconnect -l` lines are
// tab-indented under the port they belong to.
const MIXXX = `client 128: 'PortMidi' [type=user,pid=4242]
    0 'Mixxx in        '
	Connected From: 14:0`;
const RANE_LIST = (connecting) => `client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
	Connecting To: ${connecting}
    1 'Midi Through Port-1'
client 24: 'Rane ONE' [type=kernel,card=2]
    0 'Rane ONE MIDI 1 '
${MIXXX}
client 130: 'midi-router' [type=user,pid=77]
    0 'out             '
	Connecting To: 24:0[real:0]`;

test("play: refuses Midi Through subscribed onward to the Rane One when not armed", () => {
  const r = run(["play", "14:0", "x.mid"], { list: RANE_LIST("128:0, 24:0[real:0]") });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Rane ONE/);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: refuses a destination that reaches the Rane One through another client", () => {
  const r = run(["play", "14:0", "x.mid"], { list: RANE_LIST("130:0") });
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: sends through a subscription to the Rane One when armed", () => {
  const r = run(["play", "14:0", "x.mid"], { armed: true, list: RANE_LIST("24:0") });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT aplaymidi -p 14:0 -- x.mid/);
});

test("play: sends to Midi Through subscribed only to a non-Rane client", () => {
  const r = run(["play", "14:0", "x.mid"], { list: RANE_LIST("128:0") });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT aplaymidi -p 14:0 -- x.mid/);
});

test("play: another port's subscription to the Rane One does not block this port", () => {
  const list = RANE_LIST("128:0").replace("    1 'Midi Through Port-1'", "    1 'Midi Through Port-1'\n\tConnecting To: 24:0");
  const r = run(["play", "14:0", "x.mid"], { list });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SENT aplaymidi/);
});

test("play: refuses when the subscriptions cannot be listed", () => {
  const r = run(["play", "14:0", "x.mid"], { list: null });
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

// Review findings (M1-05): ways around the route check.
test("play: a port number with a leading zero is still checked", () => {
  for (const dest of ["14:00", "014:0"]) {
    const r = run(["play", dest, "x.mid"], { list: RANE_LIST("24:0") });
    assert.equal(r.status, 3, dest);
    assert.doesNotMatch(r.stdout, /SENT/);
  }
});

test("play: refuses extra arguments that aplaymidi would read as more ports", () => {
  for (const extra of [["-p", "24:0", "x.mid"], ["x.mid", "--port=24:0"], ["--port=24:0"], ["x.mid", "y.mid"]]) {
    const r = run(["play", "14:0", ...extra], { armed: true });
    assert.equal(r.status, 2, extra.join(" "));
    assert.doesNotMatch(r.stdout, /SENT/);
  }
});

test("play: passes the file after -- so it is never read as an option", () => {
  const r = run(["play", "14:0", "x.mid"]);
  assert.match(r.stdout, /SENT aplaymidi -p 14:0 -- x.mid/);
});

test("play: a user client that receives on one port and sends on another counts as a route", () => {
  const list = RANE_LIST("130:0").replace("    0 'out             '", "    0 'in              '\n    1 'out             '");
  const r = run(["play", "14:0", "x.mid"], { list });
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: a quote inside a client name does not hide the Rane in it", () => {
  const list = RANE_LIST("130:0").replace("client 24: 'Rane ONE'", "client 24: 'Bob's Rane'").replace("130:0", "24:0");
  const r = run(["play", "14:0", "x.mid"], { list });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Bob's Rane/);
});

// Review findings (M1-06): raw mode had no route check, and passed any bytes to amidi.
// A snd-virmidi device is backed by a kernel seq client that forwards what is written to its subscribers.
const VIRMIDI_LIST = (connecting) => `${ACONNECT_LIST}
client 20: 'Virtual Raw MIDI 3-0' [type=kernel,card=3]
    0 'VirMIDI 3-0     '
${connecting ? `\tConnecting To: ${connecting}` : ""}`;

test("raw: refuses a virtual device whose seq client is subscribed to the Rane One when not armed", () => {
  for (const to of ["24:0", "128:0"]) {
    const r = run(["raw", "hw:3,0,0", "90", "01", "7F"], { list: VIRMIDI_LIST(to) + "\n" + MIXXX.replace(
      "\tConnected From: 14:0", "    1 'Mixxx out       '\n\tConnecting To: 24:0") });
    assert.equal(r.status, 3, to);
    assert.doesNotMatch(r.stdout, /SENT/);
  }
});

test("raw: sends to a virtual device subscribed only to a non-Rane client", () => {
  const r = run(["raw", "hw:3,0,0", "90", "01", "7F"], { list: VIRMIDI_LIST("14:0") });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SENT amidi -p hw:3,0,0 -S 90 01 7F/);
});

test("raw: refuses when the subscriptions cannot be listed and not armed", () => {
  const r = run(["raw", "hw:3,0,0", "90", "01", "7F"], { list: null });
  assert.equal(r.status, 3);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("raw: a route to the Rane One is allowed when armed", () => {
  const r = run(["raw", "hw:3,0,0", "90", "01", "7F"], { armed: true, list: VIRMIDI_LIST("24:0") });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SENT amidi/);
});

test("raw: bytes that are not hex pairs are a usage error", () => {
  for (const bytes of [["ZZ"], ["90", "1"], ["90", "-p"], ["9001 7F"]]) {
    const r = run(["raw", "hw:3,0,0", ...bytes], { armed: true });
    assert.equal(r.status, 2, bytes.join(" "));
    assert.doesNotMatch(r.stdout, /SENT/);
  }
  assert.equal(run(["raw", "hw:3,0,0", "90017F"]).status, 0);
});

// Review finding (M1-06): the arm file is ~/.rane-armed only (CLAUDE.md); no variable can point the gate elsewhere.
test("RANE_ARM_FILE pointing at an existing file does not arm the gate", () => {
  for (const args of [["raw", "hw:2,0,0", "F0", "F7"], ["play", "24:0", "x.mid"]]) {
    const r = run(args, { env: { RANE_ARM_FILE: SCRIPT } });
    assert.equal(r.status, 3, args.join(" "));
    assert.doesNotMatch(r.stdout, /SENT/);
  }
});

// Review findings (M2-04): the route walk lives in tools/lib/rane-route.awk.
test("play: a copy of the gate without its route walk refuses when not armed (fails closed)", () => {
  const dir = stubs({ list: RANE_LIST("128:0") });
  const copy = join(dir, "midi-send");
  writeFileSync(copy, readFileSync(SCRIPT));
  chmodSync(copy, 0o755);
  const r = spawnSync(copy, ["play", "14:0", "x.mid"], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOME: dir } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /cannot parse aconnect -l/);
  assert.doesNotMatch(r.stdout, /SENT/);
});

test("play: run through a symlink, with CDPATH set, the gate still finds its route walk", () => {
  const dir = stubs({ list: RANE_LIST("24:0") });
  const link = join(dir, "bin-midi-send");
  symlinkSync(SCRIPT, link);
  const r = spawnSync(link, ["play", "14:0", "x.mid"], {
    encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOME: dir, CDPATH: `${dir}:/` } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /subscribed onward to 'Rane ONE'/);
});
