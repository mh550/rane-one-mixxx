// tools/capture records a MIDI input into M2 JSONL, read-only. These tests read FIFOs (`--device <fifo>`, or a
// stubbed `amidi -l` plus CAPTURE_SND_DIR pointing at a temp dir), so they never open a real rawmidi device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, constants } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { readJsonl } from "../tools/lib/jsonl.mjs";

const TOOL = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "capture");

// The real listing on Michael's desktop (2026-10-20), plus a near-miss name and an output-only port around it.
const AMIDI_LIST = `Dir Device    Name
IO  hw:1,0,0  Rane ONE MIDI 10
IO  hw:2,0,0  Rane ONE MIDI 1
O   hw:3,0,0  Out Only`;

function setup({ list = AMIDI_LIST } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "capture-"));
  const bin = join(dir, "bin"), snd = join(dir, "snd");
  mkdirSync(bin);
  mkdirSync(snd);
  const listing = join(dir, "amidi-list");
  if (list !== null) writeFileSync(listing, list + "\n");
  // `amidi -l` prints the listing file (absent: only the header); anything else is recorded and fails.
  writeFileSync(join(bin, "amidi"), `#!/bin/sh
if [ "$1" = -l ] && [ $# -eq 1 ]; then
  if [ -f "${listing}" ]; then cat "${listing}"; else echo "Dir Device    Name"; fi
else echo "amidi $*" >> "${join(dir, "calls")}"; exit 99; fi
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CAPTURE_SND_DIR: snd };
  return { dir, snd, listing, env, out: join(dir, "x.jsonl"), calls: join(dir, "calls") };
}

const fifo = (path) => {
  const r = spawnSync("mkfifo", [path]);
  assert.equal(r.status, 0, String(r.stderr));
  return path;
};

// Runs tools/capture in the background; `done` resolves with { status, signal, stdout, stderr, ms }.
function start(args, env) {
  const t0 = Date.now();
  const child = spawn(TOOL, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise((resolve) => child.on("close", (status, signal) =>
    resolve({ status, signal, stdout, stderr, ms: Date.now() - t0 })));
  return { child, done };
}

// Opens the FIFO for writing once the capture's reader has it open (O_NONBLOCK, polled, so a capture that never
// opens fails the test instead of hanging it), then writes the chunks `gap` ms apart.
async function feed(path, chunks, { gap = 200, close = true } = {}) {
  let fh;
  for (const t0 = Date.now(); !fh; await sleep(10)) {
    try {
      fh = await open(path, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (err) {
      if (err.code !== "ENXIO" || Date.now() - t0 > 5000) throw err; // ENXIO: no reader yet
    }
  }
  for (const c of chunks) {
    await sleep(gap);
    await fh.write(Uint8Array.from(c));
  }
  if (close) await fh.close();
  return fh;
}

test("three chunks from a FIFO (a split pitch bend, a SysEx, running status) give one strict line per message", async () => {
  const t = setup();
  const dev = fifo(join(t.dir, "dev"));
  const run = start(["--device", dev, "--out", t.out], t.env);
  await feed(dev, [
    [0xb0, 0x06, 0x5c, 0xe0, 0x15], // CC 6 = 92, then the first half of a pitch bend
    [0x3d, 0xf0, 0x7e, 0x7f, 0x06], // the pitch bend's MSB, then a SysEx begins
    [0x01, 0xf7, 0x90, 0x3c, 0x7f, 0x3c, 0x00], // the SysEx ends; note-on, and a running-status note-on velocity 0
  ]);
  const r = await run.done; // the writer closed: EOF ends the capture like a stop
  assert.equal(r.status, 0, r.stderr);
  const recs = readJsonl(t.out); // strict: keys, hex and derived values re-checked, t_us never going backwards
  assert.deepEqual(recs.map((x) => [x.bytes, x.type, x.ch, x.d1, x.d2, x.value]), [
    ["B0065C", "cc", 1, 6, 92, 92],
    ["E0153D", "pb", 1, 21, 61, 7829],
    ["F07E7F0601F7", "sysex", null, null, null, null],
    ["903C7F", "on", 1, 60, 127, 127],
    ["903C00", "on", 1, 60, 0, 0],
  ]);
  const [cc, pb, sx, on1, on2] = recs.map((x) => x.t_us);
  for (let i = 1; i < recs.length; i++) assert.ok(recs[i].t_us >= recs[i - 1].t_us);
  assert.ok(cc >= 100000, `the first read came ≈ 200 ms after the open (t_us ${cc})`);
  // A split message takes the stamp of the read that completes it; messages from one read share a stamp.
  assert.ok(pb - cc >= 100000, `pb ${pb} cc ${cc}`);
  assert.ok(sx - pb >= 100000, `sysex ${sx} pb ${pb}`);
  assert.equal(on1, sx);
  assert.equal(on2, sx);
  assert.match(r.stderr, /5 messages \(cc 1, pb 1, sysex 1, on 2\).*dropped 0/);
  assert.equal(r.stdout, "");
});

test("--seconds 1 ends the capture by itself, counted from the open, with exit 0", async () => {
  const t = setup();
  const dev = fifo(join(t.dir, "dev"));
  const run = start(["--device", dev, "--out", t.out, "--seconds", "1"], t.env);
  const fh = await feed(dev, [[0xb0, 0x06, 0x01]], { close: false }); // the writer stays open: no EOF
  const r = await run.done;
  await fh.close();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.ms >= 900 && r.ms < 4000, `took ${r.ms} ms`); // two Node start-ups on top of the second
  assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["B00601"]);
  assert.match(r.stderr, /1 messages \(cc 1\), dropped 0, 1\.\d s/);
});

test("SIGINT, SIGTERM and SIGHUP to the capture are clean stops: lines kept, summary, exit 0", async () => {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    const t = setup();
    const dev = fifo(join(t.dir, "dev"));
    const run = start(["--device", dev, "--out", t.out], t.env);
    const fh = await feed(dev, [[0x90, 0x01, 0x7f]], { close: false });
    await sleep(200);
    run.child.kill(sig);
    const r = await run.done;
    await fh.close();
    assert.equal(r.status, 0, `${sig}: ${r.stderr}`);
    assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["90017F"], sig);
    assert.match(r.stderr, /capture: stopped: 1 messages \(on 1\), dropped 0, \d+\.\d s/, sig);
  }
});

test("at the end, a partial message counts as dropped and an open SysEx is written truncated", async () => {
  let t = setup();
  let dev = fifo(join(t.dir, "dev"));
  let run = start(["--device", dev, "--out", t.out], t.env);
  await feed(dev, [[0xb0, 0x06, 0x05, 0xb0, 0x06]]);
  let r = await run.done;
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["B00605"]);
  assert.match(r.stderr, /dropped 2/);

  t = setup();
  dev = fifo(join(t.dir, "dev"));
  run = start(["--device", dev, "--out", t.out], t.env);
  await feed(dev, [[0xf0, 0x7e, 0x01]]);
  r = await run.done;
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(t.out).map((x) => [x.bytes, x.type]), [["F07E01", "sysex"]]);
});

test("--port resolves the name exactly through `amidi -l` to <snd dir>/midiC<card>D<dev> and reads it", async () => {
  const t = setup();
  const dev = fifo(join(t.snd, "midiC2D0"));
  const run = start(["--port", "Rane ONE MIDI 1", "--out", t.out], t.env);
  await feed(dev, [[0xb0, 0x06, 0x5c]]);
  const r = await run.done;
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, new RegExp(`'Rane ONE MIDI 1' is hw:2,0,0, ${dev}`));
  assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["B0065C"]);
  assert.equal(existsSync(t.calls), false, "amidi was called with something other than -l");
});

test("without CAPTURE_SND_DIR the device is /dev/snd/midiC<card>D<dev> (a card that does not exist: open fails, exit 1)", () => {
  const t = setup({ list: "Dir Device    Name\nIO  hw:97,3,0  Ghost Port" });
  const env = { ...t.env };
  delete env.CAPTURE_SND_DIR;
  const r = spawnSync(TOOL, ["--port", "Ghost Port", "--out", t.out], { env, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /'Ghost Port' is hw:97,3,0, \/dev\/snd\/midiC97D3/);
  assert.match(r.stderr, /cannot open \/dev\/snd\/midiC97D3: .*ENOENT/);
  assert.equal(existsSync(t.out), false, "the empty output of a failed open is removed");
});

test("a name amidi does not list (or only as output, or only as a prefix) exits 4 naming the listed ports; no file", () => {
  for (const name of ["Rane ONE", "Out Only", "Rane ONE MIDI 2"]) {
    const t = setup();
    const r = spawnSync(TOOL, ["--port", name, "--out", t.out], { env: t.env, encoding: "utf8" });
    assert.equal(r.status, 4, `${name}: ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`capture: no MIDI input port named '${name}' \\(amidi -l lists: Rane ONE MIDI 10, Rane ONE MIDI 1, Out Only\\)`));
    assert.equal(existsSync(t.out), false);
  }
});

test("--wait polls amidi -l until the port appears (the power-on step), and gives up with exit 4", async () => {
  let t = setup({ list: null });
  const dev = fifo(join(t.snd, "midiC2D0"));
  const run = start(["--port", "Rane ONE MIDI 1", "--out", t.out, "--wait", "5"], t.env);
  await sleep(400);
  writeFileSync(t.listing, AMIDI_LIST + "\n"); // the One powers on
  await feed(dev, [[0x80, 0x00, 0x00]]);
  const r = await run.done;
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(t.out).map((x) => x.type), ["off"]);

  t = setup({ list: null });
  const t0 = Date.now();
  const g = spawnSync(TOOL, ["--port", "Rane ONE MIDI 1", "--out", t.out, "--wait", "0.5"], { env: t.env, encoding: "utf8" });
  assert.equal(g.status, 4, g.stderr);
  assert.ok(Date.now() - t0 >= 450, "it waited");
  assert.match(g.stderr, /no MIDI input port named 'Rane ONE MIDI 1' after waiting 0.5 s/);
});

test("--out that exists is refused (exit 1, untouched) unless --force", async () => {
  const t = setup();
  writeFileSync(t.out, "keep\n");
  const dev = fifo(join(t.dir, "dev"));
  const r = spawnSync(TOOL, ["--device", dev, "--out", t.out], { env: t.env, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /exists.*--force/);
  assert.equal(readFileSync(t.out, "utf8"), "keep\n");

  const run = start(["--device", dev, "--out", t.out, "--force"], t.env);
  await feed(dev, [[0xc0, 0x05]]);
  const f = await run.done;
  assert.equal(f.status, 0, f.stderr);
  assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["C005"]);
});

test("Ctrl-C in a terminal (SIGINT to the whole process group, reader included) is a clean stop", async () => {
  const t = setup();
  const dev = fifo(join(t.dir, "dev"));
  const t0 = Date.now();
  const child = spawn(TOOL, ["--device", dev, "--out", t.out], { env: t.env, stdio: ["ignore", "ignore", "pipe"], detached: true });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise((resolve) => child.on("close", (status) => resolve(status)));
  const fh = await feed(dev, [[0xb0, 0x07, 0x40]], { close: false });
  await sleep(200);
  process.kill(-child.pid, "SIGINT");
  const status = await done;
  await fh.close();
  assert.equal(status, 0, stderr);
  assert.deepEqual(readJsonl(t.out).map((x) => x.bytes), ["B00740"]);
  assert.match(stderr, /capture: stopped: 1 messages/);
  assert.ok(Date.now() - t0 < 5000);
});

test("a failing output write (ENOSPC on /dev/full) exits 1 and takes the reader down with it", async () => {
  const t = setup();
  const dev = fifo(join(t.dir, "dev"));
  const run = start(["--device", dev, "--out", "/dev/full", "--force"], t.env);
  const fh = await feed(dev, [[0xb0, 0x06, 0x01]], { close: false });
  const r = await run.done;
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /capture: writing \/dev\/full: .*ENOSPC/);
  // No reader is left holding the device: with no reader on the FIFO, a write fails with EPIPE.
  await sleep(300);
  await assert.rejects(fh.write(Uint8Array.from([0xb0, 0x06, 0x02])), { code: "EPIPE" });
  await fh.close();
});

test("a port on a subdevice other than 0 is refused (the device node cannot choose one), exit 1", () => {
  const t = setup({ list: "Dir Device    Name\nIO  hw:2,0,1  Second Sub" });
  const r = spawnSync(TOOL, ["--port", "Second Sub", "--out", t.out], { env: t.env, encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /'Second Sub' is subdevice 1 of hw:2,0/);
  assert.equal(existsSync(t.out), false);
});

test("with --force, a capture whose device never opens leaves the old file in place (emptied), not deleted", () => {
  const t = setup({ list: "Dir Device    Name\nIO  hw:97,0,0  Ghost Port" });
  writeFileSync(t.out, "old\n");
  const env = { ...t.env };
  delete env.CAPTURE_SND_DIR;
  const r = spawnSync(TOOL, ["--port", "Ghost Port", "--out", t.out, "--force"], { env, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(existsSync(t.out), true);
});

test("the source opens only the device, read-only, and never calls amidi to send or aplaymidi", () => {
  const src = readFileSync(TOOL, "utf8").split("\n");
  const opens = src.filter((l) => /openSync|createWriteStream|open\(/.test(l));
  assert.equal(opens.length, 1, opens.join("\n"));
  assert.match(opens[0], /fs\.openSync\(path, "r"\)/);
  assert.deepEqual(src.filter((l) => /aplaymidi|amidi -[^l]|amidi"/.test(l)), []);
});

test("--help documents port, device, out, seconds, wait and the Ctrl-C stop on stdout, exit 0", () => {
  const r = spawnSync(TOOL, ["--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^usage: tools\/capture /);
  for (const word of ["--port <name>", "--device <path>", "--out <file.jsonl>", "--seconds <n>", "--wait <s>", "--force", "Ctrl-C"]) {
    assert.ok(r.stdout.includes(word), word);
  }
  assert.equal(r.stderr, "");
});
