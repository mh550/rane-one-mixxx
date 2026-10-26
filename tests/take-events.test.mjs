// tools/take-events (M5-04): every message of a capture with its time, `type ch d1 d2`, so the analysis document's
// message lists (docs/research/2026-10-24-census-analysis.md) can be re-run. --no-platter hides CC 6 and pitch bends
// on channels 1 and 2 (the decks' platters, captures/2026-10-23-census/12-hand-d2-slow.jsonl and the quick capture).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { formatLine, toRecord } from "../tools/lib/jsonl.mjs";
import { takeEvents, isPlatter } from "../tools/lib/take-events.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "take-events");
const dir = mkdtempSync(join(tmpdir(), "take-events-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const line = (status, d1, d2, t_us) => formatLine(toRecord({ status, data: [d1, d2] }, t_us));
// 8 messages: deck 1's platter pair, deck 2's, Shift (note 50 ch 16) on and off, a CC 72 on ch 1, a CC 6 on ch 5
const FIXTURE = join(dir, "f.jsonl");
writeFileSync(FIXTURE, [
  line(0xb0, 6, 71, 1_000), line(0xe0, 0x12, 0x3b, 1_000), line(0xb1, 6, 19, 250_000), line(0xe1, 0, 0x40, 250_100),
  line(0x9f, 50, 127, 1_500_000), line(0x8f, 50, 0, 1_750_000), line(0xb0, 72, 58, 2_000_000), line(0xb4, 6, 1, 3_000_000),
].join(""));
const run = (...args) => spawnSync(TOOL, args, { encoding: "utf8" });

test("isPlatter is CC 6 or a pitch bend on channel 1 or 2 only", () => {
  assert.equal(isPlatter({ type: "cc", ch: 1, d1: 6 }), true);
  assert.equal(isPlatter({ type: "pb", ch: 2, d1: 0 }), true);
  assert.equal(isPlatter({ type: "cc", ch: 5, d1: 6 }), false);
  assert.equal(isPlatter({ type: "cc", ch: 1, d1: 72 }), false);
  assert.equal(isPlatter({ type: "on", ch: 1, d1: 6 }), false);
});

test("takeEvents keeps [from, to) and, with noPlatter, drops the platter messages and counts them", () => {
  const recs = [{ t_us: 0, type: "cc", ch: 1, d1: 6 }, { t_us: 5, type: "on", ch: 16, d1: 50 },
    { t_us: 10, type: "pb", ch: 2, d1: 0 }, { t_us: 20, type: "off", ch: 16, d1: 50 }];
  assert.deepEqual(takeEvents(recs, {}).events.map((r) => r.t_us), [0, 5, 10, 20]);
  assert.deepEqual(takeEvents(recs, { fromUs: 5, toUs: 20 }), { events: [recs[1], recs[2]], hidden: 0 });
  assert.deepEqual(takeEvents(recs, { noPlatter: true }), { events: [recs[1], recs[3]], hidden: 2 });
});

test("the tool prints every message with its time, type, channel and data bytes", () => {
  const r = run(FIXTURE);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, [
    `${FIXTURE}: 8 messages, 8 shown`,
    "0.001000 s  cc ch 1 6 71",
    "0.001000 s  pb ch 1 7570",
    "0.250000 s  cc ch 2 6 19",
    "0.250100 s  pb ch 2 8192",
    "1.500000 s  on ch 16 50 127",
    "1.750000 s  off ch 16 50 0",
    "2.000000 s  cc ch 1 72 58",
    "3.000000 s  cc ch 5 6 1",
    "",
  ].join("\n"));
});

test("--no-platter, --from and --to narrow it; the header says how many platter messages were left out", () => {
  const r = run(FIXTURE, "--no-platter", "--from", "0.2", "--to", "2.5");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, [
    `${FIXTURE}: 8 messages, 3 shown (0.2-2.5 s), 2 CC 6/pitch bend on ch 1-2 left out`,
    "1.500000 s  on ch 16 50 127", "1.750000 s  off ch 16 50 0", "2.000000 s  cc ch 1 72 58", "",
  ].join("\n"));
});

test("--json prints one object with the messages as records", () => {
  const o = JSON.parse(run(FIXTURE, "--no-platter", "--json").stdout);
  assert.equal(o.messages, 8);
  assert.equal(o.hidden, 4);
  assert.deepEqual(o.events.map((e) => [e.t_us, e.type, e.ch, e.d1]), [[1_500_000, "on", 16, 50], [1_750_000, "off", 16, 50],
    [2_000_000, "cc", 1, 72], [3_000_000, "cc", 5, 6]]);
});

test("an unreadable or malformed file exits 1 naming it; --help exits 0 and names the options", () => {
  const bad = join(dir, "bad.jsonl");
  writeFileSync(bad, "{}\n");
  assert.equal(run(bad).status, 1);
  assert.match(run(bad).stderr, /bad\.jsonl:1/);
  assert.equal(run(join(dir, "missing.jsonl")).status, 1);
  const h = run("--help");
  assert.equal(h.status, 0);
  assert.match(h.stdout, /--no-platter/);
  assert.match(h.stdout, /--from <s>/);
});

for (const [take, n, ch] of [["10-hand-d1-touch.jsonl", 12, 1], ["14-hand-d2-touch.jsonl", 6, 2]]) {
  test(`take ${take.slice(0, 2)} (five taps on the vinyl top) holds ${n} messages, all CC 6 + pitch bend pairs on ch ${ch}`, () => {
    const file = join(ROOT, "captures", "2026-10-23-census", take);
    const r = run(file, "--no-platter");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`: ${n} messages, 0 shown, ${n} CC 6/pitch bend on ch 1-2 left out\n$`));
    const o = JSON.parse(run(file, "--json").stdout);
    assert.equal(o.events.length, n);
    assert.ok(o.events.every((e) => e.ch === ch && (e.type === "pb" || (e.type === "cc" && e.d1 === 6))));
    assert.deepEqual(o.events.map((e) => e.type), Array.from({ length: n }, (_, i) => (i % 2 ? "pb" : "cc")));
  });
}

test("--json through a pipe is whole: census 15's 126,224 messages, not the first 64 KiB (M5-08)", () => {
  const take = join(ROOT, "captures", "2026-10-23-census", "15-motor-d1-33.jsonl");
  const r = spawnSync(TOOL, [take, "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.length > 1 << 20, `${r.stdout.length} bytes`);
  assert.equal(JSON.parse(r.stdout).events.length, 126224);
});
