// tools/midi-send is the hardware safety gate: it must refuse the Rane One unless ~/.rane-armed exists.
// The ALSA tools are replaced by stubs on PATH, so these tests never touch real MIDI ports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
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

function stubs() {
  const dir = mkdtempSync(join(tmpdir(), "midi-send-"));
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub("amidi", `if [[ $1 == -l ]]; then cat <<'EOF'\n${AMIDI_LIST}\nEOF\nelse echo "SENT amidi $*"; fi`);
  stub("aconnect", `cat <<'EOF'\n${ACONNECT_OUT}\nEOF`);
  stub("aplaymidi", `echo "SENT aplaymidi $*"`);
  return dir;
}

function run(args, { armed = false } = {}) {
  const dir = stubs();
  const arm = join(dir, "armed");
  if (armed) writeFileSync(arm, "");
  return spawnSync(SCRIPT, args, {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RANE_ARM_FILE: arm },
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
  assert.match(r.stdout, /SENT aplaymidi -p 14:0 x.mid/);
});

test("play: rejects a destination that is not client:port", () => {
  const r = run(["play", "Rane ONE", "x.mid"], { armed: true });
  assert.equal(r.status, 2);
});

test("usage: too few arguments", () => {
  assert.equal(run(["raw", "hw:2,0,0"]).status, 2);
});
