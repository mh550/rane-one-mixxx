// tools/replay: JSONL → SMF (1 tick = 1 ms) → tools/midi-send play. The ALSA tools are stubs on PATH that log
// every call, so these tests never touch a real MIDI port; HOME is a temp dir, so the gate is never armed.
// Spec: docs/plans/2026-10-19-M2-capture-replay.md, section "Replay".
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readSmfFile } from "../tools/lib/smf.mjs";
import { readJsonl } from "../tools/lib/jsonl.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "tools", "replay");
const QUICK = join(ROOT, "captures", "2026-10-19-quick", "platter.jsonl");

const hex = (bytes) => Buffer.from(bytes).toString("hex").toUpperCase();

// Canonical M2 lines for the messages the fixtures use.
function line(t_us, bytes) {
  const b = Buffer.from(bytes, "hex");
  const s = b[0];
  const ch = s < 0xf0 ? (s & 0x0f) + 1 : null;
  let rec;
  if (s === 0xf0) rec = { type: "sysex", ch: null, d1: null, d2: null, value: null };
  else if ((s & 0xf0) === 0xb0) rec = { type: "cc", ch, d1: b[1], d2: b[2], value: b[2] };
  else if ((s & 0xf0) === 0x90) rec = { type: "on", ch, d1: b[1], d2: b[2], value: b[2] };
  else if ((s & 0xf0) === 0x80) rec = { type: "off", ch, d1: b[1], d2: b[2], value: b[2] };
  else if ((s & 0xf0) === 0xe0) rec = { type: "pb", ch, d1: b[1], d2: b[2], value: b[1] | (b[2] << 7) };
  else if (s === 0xf8) rec = { type: "clock", ch: null, d1: null, d2: null, value: null };
  else if (s === 0xf2) rec = { type: "spp", ch: null, d1: b[1], d2: b[2], value: b[1] | (b[2] << 7) };
  else throw new Error(`fixture: no line for ${bytes}`);
  return JSON.stringify({ t_us, bytes, ...rec }) + "\n";
}

// 0–60 s: a CC 6 every 250 ms with odd µs offsets, a pitch bend between each, a note pair, and a SysEx, a clock
// and a song position the replay must drop.
function fixture(dir) {
  let text = "";
  for (let i = 0; i < 240; i++) {
    const t = i * 250000 + (i % 7) * 137 + (i % 2 ? 499 : 501);
    text += line(t, hex([0xb0, 0x06, i % 128]));
    text += line(t + 1, hex([0xe0, i % 128, (i * 3) % 128]));
    if (i === 100) text += line(t + 1, "903C7F") + line(t + 2, "F07E7F0601F7") + line(t + 2, "F8") + line(t + 2, "F21020");
    if (i === 120) text += line(t + 5, "803C00");
  }
  text += line(59999999, "B00600");
  const path = join(dir, "fixture.jsonl");
  writeFileSync(path, text);
  return path;
}

const ACONNECT_OUT = `client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
client 24: 'Rane ONE' [type=kernel,card=2]
    0 'Rane ONE MIDI 1 '`;
const MIXXX = `client 128: 'PortMidi' [type=user,pid=4242]
    0 'Mixxx in        '
	Connected From: 14:0
    1 'Mixxx out       '`;
const LIST_PLAIN = `${ACONNECT_OUT}
${MIXXX}`;

// Stub ALSA tools that append "<tool> <args>" to calls.log; aplaymidi also keeps a copy of the file it was given.
function setup({ out = ACONNECT_OUT, list = LIST_PLAIN } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  const log = join(dir, "calls.log");
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub("amidi", `echo "Dir Device    Name"; echo "IO  hw:2,0,0  Rane ONE MIDI 1"`);
  const listing = list === null ? "exit 1" : `cat <<'EOF'\n${list}\nEOF`;
  stub("aconnect", `if [[ $1 == -l ]]; then\n${listing}\nelse cat <<'EOF'\n${out}\nEOF\nfi`);
  stub("aplaymidi", `cp -- "\${@: -1}" "${join(dir, "played.mid")}"`);
  return { dir, log, calls: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
}

function replay(t, args, { env = {} } = {}) {
  return spawnSync(SCRIPT, args, {
    encoding: "utf8",
    cwd: t.dir,
    env: { ...process.env, PATH: `${t.dir}:${process.env.PATH}`, HOME: t.dir, TMPDIR: t.dir, ...env },
  });
}

// SMF events (meta dropped) → [{ tick, bytes: hex }].
const smfEvents = (path) =>
  readSmfFile(path).events.filter((e) => e.kind !== "meta").map((e) => ({ tick: e.tick, bytes: hex(e.bytes) }));

// The JSONL records a replay keeps (channel messages in [from, to)), with their exact scaled time in µs.
function expected(path, { from = 0, to = Infinity, speed = 1 } = {}) {
  return readJsonl(path)
    .filter((r) => r.t_us >= from * 1e6 && r.t_us < to * 1e6 && r.ch !== null)
    .map((r) => ({ bytes: r.bytes, us: (r.t_us - from * 1e6) / speed }));
}

function assertMatches(events, want) {
  assert.equal(events.length, want.length, "event count");
  for (let i = 0; i < want.length; i++) {
    assert.equal(events[i].bytes, want[i].bytes, `event ${i} bytes`);
    assert.ok(Math.abs(events[i].tick * 1000 - want[i].us) <= 500, `event ${i}: tick ${events[i].tick} vs ${want[i].us} µs`);
  }
}

test("--dry-run --out writes an SMF with the JSONL's channel messages, each within 1 ms of its t_us", () => {
  const t = setup();
  const src = fixture(t.dir);
  const out = join(t.dir, "x.mid");
  const r = replay(t, ["--dry-run", "--out", out, src]);
  assert.equal(r.status, 0, r.stderr);
  const smf = readSmfFile(out);
  assert.equal(smf.format, 0);
  assert.equal(smf.division, 1000);
  assert.deepEqual(smf.events.filter((e) => e.kind === "meta").map((e) => [e.tick, e.meta.type, hex(e.meta.data)]),
    [[0, 0x51, "0F4240"], [60000, 0x2f, ""]]);
  const want = expected(src);
  assert.equal(want.length, 240 * 2 + 3);
  assertMatches(smfEvents(out), want);
  assert.match(r.stderr, /replay: dropped 1 sysex, 1 system, 1 real-time/);
  assert.match(r.stderr, /483 events/);
  assert.equal(t.calls(), "", "a dry run with no --to-port runs no ALSA tool");
});

test("ticks are rounded from absolute times, so no error builds up over a long run", () => {
  const t = setup();
  let text = "";
  for (let i = 0; i < 4000; i++) text += line(i * 1499 + 1, "B00601"); // every gap rounds to 1 ms or 2 ms
  const src = join(t.dir, "drift.jsonl");
  writeFileSync(src, text);
  const out = join(t.dir, "x.mid");
  assert.equal(replay(t, ["--dry-run", "--out", out, src]).status, 0);
  assertMatches(smfEvents(out), expected(src));
});

test("--speed 2 halves the gaps", () => {
  const t = setup();
  const src = fixture(t.dir);
  const one = join(t.dir, "one.mid"), two = join(t.dir, "two.mid");
  assert.equal(replay(t, ["--dry-run", "--out", one, src]).status, 0);
  const r = replay(t, ["--dry-run", "--out", two, "--speed", "2", src]);
  assert.equal(r.status, 0, r.stderr);
  const a = smfEvents(one), b = smfEvents(two);
  assertMatches(b, expected(src, { speed: 2 }));
  // Over 240 quarter-second steps: the whole run takes half as long, and every gap is half (± rounding).
  assert.ok(Math.abs(b.at(-1).tick - a.at(-1).tick / 2) <= 1);
  for (let i = 1; i < a.length; i++) assert.ok(Math.abs((b[i].tick - b[i - 1].tick) - (a[i].tick - a[i - 1].tick) / 2) <= 1, `gap ${i}`);
});

test("--from 20 --to 37 keeps only that range, timed from 20 s", () => {
  const t = setup();
  const src = fixture(t.dir);
  const out = join(t.dir, "x.mid");
  const r = replay(t, ["--dry-run", "--out", out, "--from", "20", "--to", "37", src]);
  assert.equal(r.status, 0, r.stderr);
  const want = expected(src, { from: 20, to: 37 });
  assert.equal(want.length, 17 * 4 * 2 + 2); // 4 CC/s and 4 pb/s for 17 s, plus the note pair at 25 s and 30 s
  const events = smfEvents(out);
  assertMatches(events, want);
  assert.equal(events[0].bytes, "B00650"); // i = 80, the first step at or after 20 s, is at 20.000912 s
  assert.equal(events[0].tick, 1);
  assert.ok(events.at(-1).tick < 17000);
  // The dropped messages at 25 s are inside the range and counted.
  assert.match(r.stderr, /dropped 1 sysex, 1 system, 1 real-time/);
});

test("--from and --to that keep nothing exit 1 and write nothing", () => {
  const t = setup();
  const src = fixture(t.dir);
  const out = join(t.dir, "x.mid");
  const r = replay(t, ["--dry-run", "--out", out, "--from", "61", src]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing to replay/);
  assert.equal(existsSync(out), false);
});

test("a JSONL that breaks the format exits 1 naming the line", () => {
  const t = setup();
  const src = join(t.dir, "bad.jsonl");
  writeFileSync(src, line(0, "B00601") + line(5, "B00602").replace('"cc"', '"on"'));
  const r = replay(t, ["--dry-run", src]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bad\.jsonl:2/);
});

test("--dry-run alone prints the count, duration and the command it would run, and writes no file", () => {
  const t = setup();
  const src = fixture(t.dir);
  const r = replay(t, ["--dry-run", "--from", "20", "--to", "37", src]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /138 events, 16\.\d{3} s/);
  assert.match(r.stderr, /would run: tools\/midi-send play <client:port> \S+\.mid/);
  assert.deepEqual(readdirSync(t.dir).filter((f) => f.endsWith(".mid") || f.startsWith("replay-")), []);
});

test("the committed quick capture: --from 19 --to 21 keeps 3396 events, 1697 of them CC 6", () => {
  const t = setup();
  const out = join(t.dir, "q.mid");
  const r = replay(t, ["--dry-run", "--out", out, "--from", "19", "--to", "21", QUICK]);
  assert.equal(r.status, 0, r.stderr);
  const events = smfEvents(out);
  assert.equal(events.length, 3396);
  assert.equal(events.filter((e) => e.bytes.startsWith("B006")).length, 1697);
});

test("--to-port 'Midi Through' resolves the client by name and runs tools/midi-send play 14:0", () => {
  const t = setup();
  const src = fixture(t.dir);
  const r = replay(t, ["--to-port", "Midi Through", "--from", "20", "--to", "37", src]);
  assert.equal(r.status, 0, r.stderr);
  const m = r.stderr.match(/^replay: running tools\/midi-send play 14:0 (\S+\.mid)$/m);
  assert.ok(m, r.stderr);
  // midi-send ran its own checks and was the one that started the player, with its own argument form.
  const calls = t.calls();
  assert.match(calls, /^aconnect -o$/m);
  assert.match(calls, /^aconnect -l$/m);
  assert.deepEqual(calls.split("\n").filter((l) => l.startsWith("aplaymidi")), [`aplaymidi -p 14:0 -- ${m[1]}`]);
  assertMatches(smfEvents(join(t.dir, "played.mid")), expected(src, { from: 20, to: 37 }));
  assert.equal(existsSync(m[1]), false, "the temp SMF is deleted after midi-send returns");
  assert.equal(existsSync(dirname(m[1])), false, "and so is its directory");
});

test("tools/replay never names the player itself (source grep)", () => {
  const source = readFileSync(SCRIPT, "utf8");
  assert.doesNotMatch(source, /aplaymidi|\bamidi\b/);
  assert.match(source, /midi-send/);
});

test("a Rane name exits 3 before any ALSA tool runs", () => {
  for (const name of ["Rane ONE", "rane one", "My RANE bridge"]) {
    const t = setup();
    const src = fixture(t.dir);
    const r = replay(t, ["--to-port", name, src]);
    assert.equal(r.status, 3, name);
    assert.match(r.stderr, /refusing to replay into the Rane One/);
    assert.equal(t.calls(), "", name);
  }
});

test("an absent port name exits 4 and sends nothing", () => {
  const t = setup();
  const src = fixture(t.dir);
  for (const name of ["Midi", "midi through", "Midi Through Port-0"]) {
    const r = replay(t, ["--to-port", name, src]);
    assert.equal(r.status, 4, name);
    assert.match(r.stderr, /no MIDI destination named/);
  }
  assert.doesNotMatch(t.calls(), /aplaymidi/);
});

test("two clients with the same name exit 4: the destination would be a guess", () => {
  const t = setup({ out: `${ACONNECT_OUT}\nclient 20: 'Midi Through' [type=kernel]\n    0 'Midi Through Port-0'` });
  const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
  assert.equal(r.status, 4);
  assert.match(r.stderr, /2 clients/);
  assert.doesNotMatch(t.calls(), /aplaymidi/);
});

// Midi Through → a user client (Mixxx bound to Midi Through in, and to the One out) → Rane One. The gate only
// walks this when disarmed; replay walks it whatever the arm state (D13: replays go through Midi Through only).
const ROUTED = `client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
	Connecting To: 128:0
client 24: 'Rane ONE' [type=kernel,card=2]
    0 'Rane ONE MIDI 1 '
	Connected From: 128:1
client 128: 'PortMidi' [type=user,pid=4242]
    0 'Mixxx in        '
	Connected From: 14:0
    1 'Mixxx out       '
	Connecting To: 24:0`;

test("a route from Midi Through through a user client to the Rane One exits 3, armed or not", () => {
  for (const armed of [false, true]) {
    const t = setup({ list: ROUTED });
    if (armed) writeFileSync(join(t.dir, ".rane-armed"), "");
    const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
    assert.equal(r.status, 3, `armed=${armed}: ${r.stderr}`);
    assert.match(r.stderr, /reaches 'Rane ONE'/);
    assert.doesNotMatch(t.calls(), /aplaymidi/);
  }
});

test("--dry-run --to-port runs the same checks and sends nothing", () => {
  const t = setup({ list: ROUTED });
  assert.equal(replay(t, ["--dry-run", "--to-port", "Midi Through", fixture(t.dir)]).status, 3);
  const ok = setup();
  const r = replay(ok, ["--dry-run", "--to-port", "Midi Through", fixture(ok.dir)]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /would run: tools\/midi-send play 14:0 /);
  assert.doesNotMatch(ok.calls(), /aplaymidi/);
});

test("subscriptions that cannot be listed exit 3 (fails closed)", () => {
  const t = setup({ list: null });
  const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
  assert.equal(r.status, 3);
  assert.doesNotMatch(t.calls(), /aplaymidi/);
});

test("midi-send's refusal passes through: exit 4 from the gate is replay's exit", () => {
  // aconnect -o names client 14 for replay, then has no client 14 when midi-send asks again.
  const t = setup();
  const counter = join(t.dir, "n");
  writeFileSync(join(t.dir, "aconnect"), `#!/usr/bin/env bash
echo "aconnect $*" >> "${t.log}"
if [[ $1 == -l ]]; then cat <<'EOF'
${LIST_PLAIN}
EOF
elif [[ -e "${counter}" ]]; then echo "client 99: 'Other' [type=kernel]"
else touch "${counter}"; cat <<'EOF'
${ACONNECT_OUT}
EOF
fi`);
  const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
  assert.equal(r.status, 4, r.stderr);
  assert.match(r.stderr, /refused: 14:0 is not a known MIDI destination/);
  assert.doesNotMatch(t.calls(), /aplaymidi/);
  assert.deepEqual(readdirSync(t.dir).filter((f) => f.startsWith("replay-")), [], "the temp dir is removed on failure too");
});

// Review findings (M2-04).
test("--dry-run --out refuses an existing file (such as the input) unless --force", () => {
  const t = setup();
  const src = fixture(t.dir);
  const before = readFileSync(src, "utf8");
  const r = replay(t, ["--dry-run", "--out", src, src]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /exists; use --force/);
  assert.equal(readFileSync(src, "utf8"), before, "the capture is untouched");
  const out = join(t.dir, "x.mid");
  writeFileSync(out, "old");
  assert.equal(replay(t, ["--dry-run", "--out", out, src]).status, 1);
  assert.equal(readFileSync(out, "utf8"), "old");
  const f = replay(t, ["--dry-run", "--force", "--out", out, src]);
  assert.equal(f.status, 0, f.stderr);
  assert.equal(smfEvents(out).length, 483);
});

test("the route walk failing exits 3 (fails closed)", () => {
  const t = setup();
  writeFileSync(join(t.dir, "awk"), `#!/usr/bin/env bash\necho "awk $*" >> "${t.log}"\nexit 2\n`, { mode: 0o755 });
  const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /cannot rule out a route/);
  assert.doesNotMatch(t.calls(), /aplaymidi/);
});

test("a route through a chain of kernel clients to the Rane One exits 3", () => {
  const list = `client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
	Connecting To: 20:0
client 20: 'Bridge' [type=kernel]
    0 'Bridge Port-0'
	Connecting To: 24:0
client 24: 'Rane ONE' [type=kernel,card=2]
    0 'Rane ONE MIDI 1 '`;
  const t = setup({ list });
  const r = replay(t, ["--to-port", "Midi Through", fixture(t.dir)]);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /reaches 'Rane ONE'/);
});

test("SIGTERM while midi-send plays stops the player, removes the temp SMF and exits 143", async () => {
  const t = setup();
  const started = join(t.dir, "started");
  writeFileSync(join(t.dir, "aplaymidi"), `#!/usr/bin/env bash
echo "aplaymidi $*" >> "${t.log}"
trap 'echo "aplaymidi TERM" >> "${t.log}"; exit 143' TERM
touch "${started}"
sleep 10 & wait
`, { mode: 0o755 });
  const { spawn } = await import("node:child_process");
  const child = spawn(SCRIPT, ["--to-port", "Midi Through", fixture(t.dir)], {
    cwd: t.dir, stdio: "ignore",
    env: { ...process.env, PATH: `${t.dir}:${process.env.PATH}`, HOME: t.dir, TMPDIR: t.dir },
  });
  const exited = new Promise((res) => child.on("exit", (code, signal) => res({ code, signal })));
  for (let i = 0; i < 200 && !existsSync(started); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(existsSync(started), "the player started");
  child.kill("SIGTERM");
  const { code } = await exited;
  assert.equal(code, 143);
  assert.match(t.calls(), /^aplaymidi TERM$/m);
  assert.deepEqual(readdirSync(t.dir).filter((f) => f.startsWith("replay-")), []);
});

test("SIGTERM before midi-send starts leaves no temp directory", async () => {
  // A capture big enough that reading it takes a while; the signal lands during the read or the SMF write.
  const t = setup();
  let text = "";
  for (let i = 0; i < 400000; i++) text += line(i * 100, "B00601"); // about 2 s to read
  const src = join(t.dir, "big.jsonl");
  writeFileSync(src, text);
  const { spawn } = await import("node:child_process");
  const child = spawn(SCRIPT, ["--to-port", "Midi Through", src], {
    cwd: t.dir, stdio: "ignore",
    env: { ...process.env, PATH: `${t.dir}:${process.env.PATH}`, HOME: t.dir, TMPDIR: t.dir },
  });
  const exited = new Promise((res) => child.on("exit", (code) => res(code)));
  await new Promise((r) => setTimeout(r, 500));
  child.kill("SIGTERM");
  const code = await exited;
  assert.equal(code, 143);
  assert.doesNotMatch(t.calls(), /aplaymidi/);
  assert.deepEqual(readdirSync(t.dir).filter((f) => f.startsWith("replay-")), []);
});
