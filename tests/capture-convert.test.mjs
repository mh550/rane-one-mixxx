// tools/capture-convert turns an SMF (arecordmidi's capture) into M2 JSONL. The first tests check the committed
// conversion of the quick capture (captures/2026-10-19-quick/platter.jsonl); the rest run the tool in temp dirs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonl } from "../tools/lib/jsonl.mjs";
import { writeSmf } from "../tools/lib/smf.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "capture-convert");
const JSONL = join(ROOT, "captures/2026-10-19-quick/platter.jsonl");

const run = (args, cwd) => spawnSync(TOOL, args, { encoding: "utf8", cwd });

test("the committed platter.jsonl has 58650 strict lines, t_us non-decreasing, last t_us 48.38–48.40 s", () => {
  const recs = readJsonl(JSONL); // strict: every line re-derived from its bytes, t_us never going backwards
  assert.equal(recs.length, 58650);
  for (let i = 1; i < recs.length; i++) assert.ok(recs[i].t_us >= recs[i - 1].t_us, `line ${i + 1}`);
  const last = recs[recs.length - 1].t_us;
  assert.ok(last >= 48380000 && last <= 48400000, `last t_us ${last}`);
  assert.equal(last, 48390000); // last tick 48,390 at 1 ms per tick (M2 plan, Evidence)
});

test("platter.jsonl holds 29323 CC 6, 29323 pitch bend and 4 notes, all on channel 1", () => {
  const recs = readJsonl(JSONL);
  const count = (f) => recs.filter(f).length;
  assert.equal(count((r) => r.type === "cc" && r.d1 === 6), 29323);
  assert.equal(count((r) => r.type === "cc"), 29323);
  assert.equal(count((r) => r.type === "pb"), 29323);
  assert.equal(count((r) => r.type === "on" || r.type === "off"), 4);
  assert.equal(count((r) => r.ch === 1), 58650);
  // The plan's example lines are the file's first three.
  const firstLines = readFileSync(JSONL, "utf8").split("\n").slice(0, 3);
  assert.deepEqual(firstLines, [
    '{"t_us":2651000,"bytes":"B0065C","type":"cc","ch":1,"d1":6,"d2":92,"value":92}',
    '{"t_us":2651000,"bytes":"E0153D","type":"pb","ch":1,"d1":21,"d2":61,"value":7829}',
    '{"t_us":2673000,"bytes":"B0065D","type":"cc","ch":1,"d1":6,"d2":93,"value":93}',
  ]);
});

test("converting platter.mid again reproduces the committed platter.jsonl byte for byte", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-convert-"));
  const out = join(dir, "platter.jsonl");
  const r = run([join(ROOT, "captures/2026-10-19-quick/platter.mid"), "--out", out], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readFileSync(out), readFileSync(JSONL));
  assert.match(r.stderr, /58650 messages/);
});

function fixture(events, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "capture-convert-"));
  const mid = join(dir, "step.mid");
  writeFileSync(mid, opts.raw ?? writeSmf({ division: 1000, tempo: 1000000, events }));
  return { dir, mid, jsonl: join(dir, "step.jsonl") };
}
const ev = (tick, ...bytes) => ({ tick, kind: bytes[0] === 0xf0 ? "sysex" : "midi", bytes: Uint8Array.from(bytes) });

test("writes next to the input with .mid → .jsonl, SysEx kept, meta skipped, and refuses to overwrite a different file unless --force", () => {
  const f = fixture([ev(0, 0xb0, 6, 92), ev(5, 0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7), ev(7, 0x90, 60, 0)]);
  let r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes, x.type]), [
    [0, "B0065C", "cc"], [5000, "F07E7F0601F7", "sysex"], [7000, "903C00", "on"],
  ]);
  // Converting again onto an identical file is a no-op (so the step command re-runs on the committed file).
  const mtime = statSync(f.jsonl).mtimeMs;
  r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /already up to date/);
  assert.equal(statSync(f.jsonl).mtimeMs, mtime);
  // A different existing file is refused.
  writeFileSync(f.jsonl, "");
  r = run([f.mid], f.dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /exists and differs.*--force/);
  assert.equal(readFileSync(f.jsonl, "utf8"), "");
  r = run([f.mid, "--force"], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readJsonl(f.jsonl).length, 3);
});

test("an F7 escape event's bytes go through the same parser and may yield several messages", () => {
  // Track by hand: F7 escape carrying a whole CC and the first byte of another, then a second escape finishing it.
  const body = [0x00, 0xf7, 0x04, 0xb0, 0x07, 0x10, 0xb1, 0x0a, 0xf7, 0x02, 0x07, 0x11, 0x00, 0xff, 0x2f, 0x00];
  const raw = Buffer.concat([
    Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x03, 0xe8, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, body.length]),
    Buffer.from(body),
  ]);
  const f = fixture(null, { raw });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[0, "B00710"], [5000, "B10711"]]); // no tempo event: 500 µs per tick
});

test("a broken SMF exits 1 naming the problem and leaves no output file", () => {
  const f = fixture(null, { raw: Buffer.from("MThd\0\0\0\x06\0\0\0\x01\xe7\x28", "latin1") });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^capture-convert: .*SMPTE/m);
  assert.equal(existsSync(f.jsonl), false);
  const missing = run([join(f.dir, "nope.mid")], f.dir);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ENOENT/);
});

test("--help prints the usage on stdout and exits 0", () => {
  const r = run(["--help"], ROOT);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^usage: tools\/capture-convert <file\.mid> \[--out <file\.jsonl>\] \[--force\] \[--allow-dropped\]/);
});

// A track body by hand, for events writeSmf won't produce (divided SysEx, escapes). Division 1000, no tempo.
const rawTrack = (body) => Buffer.concat([
  Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x03, 0xe8, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, body.length]),
  Buffer.from(body),
]);
const END = [0x00, 0xff, 0x2f, 0x00];

test("a SysEx divided into an F0 packet and F7 continuations (SMF 1.0) comes out as one line", () => {
  const f = fixture(null, { raw: rawTrack([0x00, 0xf0, 0x03, 0x7e, 0x7f, 0x06, 0x0a, 0xf7, 0x02, 0x01, 0xf7, 0x00, 0xb0, 6, 92, ...END]) });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[5000, "F07E7F0601F7"], [5000, "B0065C"]]);
});

test("an F7 escape whose bytes start with F0 is an escape too", () => {
  const f = fixture(null, { raw: rawTrack([0x00, 0xf7, 0x02, 0xf0, 0x7e, 0x0a, 0xf7, 0x02, 0x01, 0xf7, ...END]) });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[5000, "F07E01F7"]]);
});

test("a SysEx still open at the end of the file is written truncated at the last event's time", () => {
  const f = fixture(null, { raw: rawTrack([0x00, 0xb0, 6, 92, 0x0a, 0xf7, 0x03, 0xf8, 0xf0, 0x7e, ...END]) });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[0, "B0065C"], [5000, "F8"], [5000, "F07E"]]);
});

test("a SysEx left open by a packet and closed by a channel event is written truncated before it", () => {
  const f = fixture(null, { raw: rawTrack([0x00, 0xf0, 0x02, 0x7e, 0x7f, 0x0a, 0xb0, 6, 92, ...END]) });
  const r = run([f.mid], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[5000, "F07E7F"], [5000, "B0065C"]]);
});

test("bytes the parser drops fail the conversion (exit 1, no file) unless --allow-dropped", () => {
  const f = fixture(null, { raw: rawTrack([0x00, 0xf7, 0x02, 0xb1, 0x0a, 0x00, 0xb0, 6, 92, ...END]) });
  let r = run([f.mid], f.dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /dropped 2 bytes.*--allow-dropped/);
  assert.equal(existsSync(f.jsonl), false);
  r = run([f.mid, "--allow-dropped"], f.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /dropped 2/);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => x.bytes), ["B0065C"]);
});

test("--force replaces the file through a rename and a failed conversion keeps the old one", () => {
  const f = fixture([ev(0, 0xb0, 6, 92)]);
  assert.equal(run([f.mid], f.dir).status, 0);
  const before = readFileSync(f.jsonl);
  writeFileSync(f.mid, "garbage");
  assert.equal(run([f.mid, "--force"], f.dir).status, 1);
  assert.deepEqual(readFileSync(f.jsonl), before);
  writeFileSync(f.mid, writeSmf({ events: [ev(3, 0xb0, 6, 93)] }));
  assert.equal(run([f.mid, "--force"], f.dir).status, 0);
  assert.deepEqual(readJsonl(f.jsonl).map((x) => [x.t_us, x.bytes]), [[3000, "B0065D"]]);
  assert.deepEqual(readdirSync(f.dir).sort(), ["step.jsonl", "step.mid"]);
});

test("an input ending in .midi (any case) gets .jsonl", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-convert-"));
  writeFileSync(join(dir, "x.MIDI"), writeSmf({ events: [ev(0, 0xb0, 6, 92)] }));
  const r = run(["x.MIDI"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readJsonl(join(dir, "x.jsonl")).length, 1);
});
