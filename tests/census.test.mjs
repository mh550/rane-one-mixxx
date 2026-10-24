// tools/census turns M2 JSONL captures into the MK1 MIDI map CSV, and diffs it against the MK2 djay map.
// The first tests run the tool on the synthetic tests/fixtures/census-small.jsonl (see tests/fixtures/README.md);
// the rest check tools/lib/census.mjs rules on inline records, and the --diff output; tests/census-map.test.mjs checks the committed MK1 CSV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { toRecord } from "../tools/lib/jsonl.mjs";
import { census, parseCsv, readMk2, diffCensus, formatCsv, HEADER, DIFF_HEADER } from "../tools/lib/census.mjs";
import { readCensusCsv as readCensusCsvRows } from "../tools/lib/census.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "census");
const SMALL = "tests/fixtures/census-small.jsonl";
const PLATTER = "captures/2026-10-19-quick/platter.jsonl";
// The seven takes the committed reference/rane-one-mk1-midi-map.csv is the census of (tests/census-map.test.mjs).
const CENSUS_TAKES = ["02-census-mixer", "03-census-d1-controls", "04-census-d1-pads", "05-census-d2-controls",
  "06-census-d2-pads", "27-census-d1-pads-shift", "28-census-d2-pads-shift"].map((t) => `captures/2026-10-23-census/${t}.jsonl`);

const run = (args, cwd = ROOT) => spawnSync(TOOL, args, { encoding: "utf8", cwd });

// CSV text → { comments, header, rows: [{column: value}] }; leading "#" lines are comments.
function readCensusCsv(text) {
  const lines = text.split("\n");
  const comments = [];
  while (lines[0]?.startsWith("#")) comments.push(lines.shift());
  const table = parseCsv(lines.join("\n"));
  const header = table.shift();
  return { comments, header, rows: table.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]))) };
}

// Records from [status, d1, d2?] triples, 1 ms apart.
const recs = (...msgs) => msgs.map(([status, ...data], i) => toRecord({ status, data }, i * 1000));
const one = (records, opts) => census([{ file: "x.jsonl", records }], opts);

test("the fixture gives the plan's columns, one row per control, sorted by channel, then number (empty first)", () => {
  const r = run([SMALL]);
  assert.equal(r.status, 0, r.stderr);
  const { comments, header, rows } = readCensusCsv(r.stdout);
  assert.deepEqual(header, ["control", "status", "channel", "number", "min", "max", "sends_on_release",
    "pair_14bit_msb", "pair_14bit_lsb", "shift", "source_file"]);
  assert.deepEqual(header, HEADER);
  assert.match(comments[0], /^# rane-one-mk1-midi-map · tools\/census tests\/fixtures\/census-small\.jsonl · \d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(rows.map((x) => [x.control, x.status, x.channel, x.number]), [
    ["pb ch1", "E0", "1", ""],
    ["note ch1 10", "90", "1", "10"],
    ["note ch1 11", "90", "1", "11"],
    ["cc ch2 7", "B0", "2", "7"],
    ["cc ch2 9", "B0", "2", "9"],
  ]);
  const by = Object.fromEntries(rows.map((x) => [x.control, x]));
  // Only the note with a release sends on release.
  assert.deepEqual(rows.filter((x) => x.sends_on_release === "true").map((x) => x.control), ["note ch1 10"]);
  assert.deepEqual(rows.map((x) => x.sends_on_release), ["false", "true", "false", "false", "false"]);
  // The sweep is 0/127; the pair is one row, MSB/LSB filled, combined 14-bit range; CC 41 has no row of its own.
  assert.deepEqual([by["cc ch2 7"].min, by["cc ch2 7"].max], ["0", "127"]);
  assert.deepEqual([by["cc ch2 7"].pair_14bit_msb, by["cc ch2 7"].pair_14bit_lsb], ["", ""]);
  const pair = by["cc ch2 9"];
  assert.deepEqual([pair.pair_14bit_msb, pair.pair_14bit_lsb, pair.min, pair.max], ["9", "41", "0", "16383"]);
  assert.equal(rows.some((x) => x.number === "41"), false);
  assert.deepEqual([by["pb ch1"].min, by["pb ch1"].max], ["0", "16383"]);
  assert.deepEqual([by["note ch1 10"].min, by["note ch1 10"].max], ["127", "127"]);
  assert.deepEqual([by["note ch1 11"].min, by["note ch1 11"].max], ["100", "100"]);
  // No --shift: the column is empty. Every row came from the fixture.
  assert.ok(rows.every((x) => x.shift === "" && x.source_file === SMALL));
  assert.match(r.stderr, /140 messages/);
});

test("--out writes the CSV with --comment lines, refuses to overwrite unless --force", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-"));
  const out = join(dir, "map.csv");
  let r = run([SMALL, "--out", out, "--comment", "synthetic test"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  const csv = readCensusCsv(readFileSync(out, "utf8"));
  assert.equal(csv.comments[1], "# synthetic test");
  assert.equal(csv.rows.length, 5);
  writeFileSync(out, "keep\n");
  r = run([SMALL, "--out", out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /exists.*--force/);
  assert.equal(readFileSync(out, "utf8"), "keep\n");
  r = run([SMALL, "--out", out, "--force"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readCensusCsv(readFileSync(out, "utf8")).rows.length, 5);
});

test("a --comment with a line break, or the same capture twice, is a usage error (exit 2)", () => {
  let r = run([SMALL, "--comment", "partial\ncontrol,x"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--comment.*line break/);
  r = run([SMALL, `./${SMALL}`]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /given twice/);
});

test("a broken or missing input exits 1 naming file and line, and writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-"));
  const bad = join(dir, "bad.jsonl");
  writeFileSync(bad, '{"t_us":0,"bytes":"B0065C","type":"cc","ch":2,"d1":6,"d2":92,"value":92}\n');
  const out = join(dir, "map.csv");
  let r = run([bad, "--out", out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bad\.jsonl:1: ch is 2/);
  assert.equal(existsSync(out), false);
  r = run([join(dir, "nope.jsonl")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ENOENT/);
});

test("a note's release is an off or an on with value 0; its min/max count only note-ons with velocity > 0", () => {
  const rows = one(recs([0x90, 1, 90], [0x90, 1, 0], [0x90, 1, 30], [0x80, 1, 64], [0x9f, 2, 5]));
  assert.deepEqual(rows.map((x) => [x.control, x.min, x.max, x.sends_on_release]), [
    ["note ch1 1", 30, 90, true],
    ["note ch16 2", 5, 5, false],
  ]);
  // A note seen only as releases has no on-velocity range.
  const [onlyOff] = one(recs([0x80, 3, 0]));
  assert.deepEqual([onlyOff.min, onlyOff.max, onlyOff.sends_on_release], [null, null, true]);
});

test("a CC sends on release only when its values alternate between 0 and one other value", () => {
  const button = (vals) => one(recs(...vals.map((v) => [0xb0, 20, v])))[0].sends_on_release;
  assert.equal(button([127, 0, 127, 0]), true);
  assert.equal(button([0, 64, 0]), true);
  assert.equal(button([127, 127, 0]), false); // repeats: not alternating
  assert.equal(button([127, 0, 64, 0]), false); // three settings
  assert.equal(button([127]), false); // never released
  assert.equal(button([5, 6, 5]), false); // no 0
});

test("a 14-bit pair needs ≥ 90 % of the rarer CC adjacent to the other on its channel; otherwise two rows", () => {
  // 10 pairs, plus one stray MSB: a pair. Combined values from adjacent (MSB, LSB) messages only.
  const msgs = [];
  for (let i = 0; i < 10; i++) msgs.push([0xb0, 1, i], [0xb0, 33, 127 - i]);
  msgs.push([0xb0, 1, 100]);
  let rows = one(recs(...msgs));
  assert.deepEqual(rows.map((x) => [x.control, x.pair_14bit_msb, x.pair_14bit_lsb, x.min, x.max]), [
    ["cc ch1 1", 1, 33, (0 << 7) | 127, (9 << 7) | 118],
  ]);
  // A message on another channel in between does not break adjacency; any other message on the same channel does
  // (a CC or, as the plan says "on that channel", a note).
  rows = one(recs([0xb0, 2, 1], [0xb1, 5, 5], [0xb0, 34, 1], [0xb0, 2, 2], [0xb0, 7, 0], [0xb0, 34, 2]));
  assert.deepEqual(rows.map((x) => x.control), ["cc ch1 2", "cc ch1 7", "cc ch1 34", "cc ch2 5"]);
  assert.deepEqual(rows.map((x) => x.pair_14bit_msb), [null, null, null, null]);
  rows = one(recs([0xb0, 2, 1], [0x90, 60, 1], [0xb0, 34, 1]));
  assert.deepEqual(rows.map((x) => [x.control, x.pair_14bit_msb]), [["cc ch1 2", null], ["cc ch1 34", null], ["note ch1 60", null]]);
  // CC 32+ never starts a pair (CC 40 and 72 are two CCs).
  rows = one(recs([0xb0, 40, 1], [0xb0, 72, 1]));
  assert.deepEqual(rows.map((x) => x.control), ["cc ch1 40", "cc ch1 72"]);
  // Adjacency is within one file: a pair split across two files' ends is not adjacent.
  rows = census([{ file: "a.jsonl", records: recs([0xb0, 3, 1]) }, { file: "b.jsonl", records: recs([0xb0, 35, 1]) }]);
  assert.deepEqual(rows.map((x) => [x.control, x.source_file]), [["cc ch1 3", "a.jsonl"], ["cc ch1 35", "b.jsonl"]]);
});

test("pair values follow the stream's order: an orphan LSB at the start and LSB-only updates combine with the right MSB", () => {
  const pair = (...msgs) => one(recs(...msgs.map(([n, v]) => [0xb0, n, v])))[0];
  // MSB first, but the capture opens on an LSB: true values 1<<7|0, 2<<7|127, 3<<7|5.
  let row = pair([41, 99], [9, 1], [41, 0], [9, 2], [41, 127], [9, 3], [41, 5]);
  assert.deepEqual([row.control, row.min, row.max], ["cc ch1 9", 128, 389]);
  // LSB-only updates while the MSB stays: 128, 129, 130, then 5<<7|0.
  row = pair([9, 1], [41, 0], [41, 1], [41, 2], [9, 5], [41, 0]);
  assert.deepEqual([row.min, row.max], [128, 640]);
  // LSB first throughout: each MSB completes the value with the LSB before it.
  row = pair([41, 3], [9, 1], [41, 4], [9, 2], [41, 9], [9, 0]);
  assert.deepEqual([row.min, row.max], [9, 260]);
});

test("a capture stopped mid-pair ties the neighbour counts; the halves sent together still set the order (M2 review #4)", () => {
  // Each pair's two halves arrive in one read (same t_us), 10 ms after the previous pair.
  const timed = (...pairs) => pairs.flat().map(([n, v], i) => toRecord({ status: 0xb0, data: [n, v] }, Math.floor(i / 2) * 10000));
  const pair = (records) => one(records)[0];
  // LSB first, then one more LSB as the capture stops: true values 100, 120, 1<<7|10 = 138.
  let row = pair(timed([[41, 100], [9, 0]], [[41, 120], [9, 0]], [[41, 10], [9, 1]], [[41, 20]]));
  assert.deepEqual([row.control, row.min, row.max], ["cc ch1 9", 100, 138]);
  // MSB first, then one more MSB as the capture stops: true values 1<<7|5 = 133, 2<<7|0 = 256.
  row = pair(timed([[9, 1], [41, 5]], [[9, 2], [41, 0]], [[9, 3]]));
  assert.deepEqual([row.min, row.max], [133, 256]);
});

test("each accepted pair is reported through opts.log with its counts and share", () => {
  const lines = [];
  one(recs([0xb1, 9, 1], [0xb1, 41, 0], [0xb1, 9, 2], [0xb1, 41, 0], [0xb1, 41, 1]), { log: (m) => lines.push(m) });
  assert.deepEqual(lines, ["x.jsonl ch2: CC 9/41 taken as a 14-bit pair (CC 9 ×2, CC 41 ×3; 2 of 2 of CC 9 adjacent)"]);
});

test("a CC button's alternation is judged within each file", () => {
  const rows = census([
    { file: "a.jsonl", records: recs([0xb0, 20, 0], [0xb0, 20, 127]) },
    { file: "b.jsonl", records: recs([0xb0, 20, 127], [0xb0, 20, 0]) },
  ]);
  assert.equal(rows[0].sends_on_release, true);
});

test("other kinds: poly pressure, program, channel pressure, pitch bend; SysEx and system messages get no row", () => {
  const rows = one(recs([0xa0, 9, 3], [0xc0, 4], [0xc0, 7], [0xd0, 50], [0xe0, 0, 64], [0xf0, 1, 2, 3, 4, 5],
    [0xf8], [0xf2, 0, 1]));
  assert.deepEqual(rows.map((x) => [x.control, x.status, x.number, x.min, x.max]), [
    ["pc ch1", "C0", null, 4, 7],
    ["cp ch1", "D0", null, 50, 50],
    ["pb ch1", "E0", null, 8192, 8192],
    ["pat ch1 9", "A0", 9, 3, 3],
  ]);
  assert.ok(rows.every((x) => x.sends_on_release === false));
});

test("--shift marks rows true when every message came with the Shift note held, false if none, both otherwise", () => {
  const SHIFT = { ch: 16, note: 50 };
  const rows = one(recs([0x90, 1, 127], [0x80, 1, 0], [0x9f, 50, 127], [0x90, 2, 127], [0x80, 2, 0],
    [0x90, 1, 127], [0x8f, 50, 0], [0x90, 3, 127], [0x9f, 50, 0]), { shift: SHIFT });
  const by = Object.fromEntries(rows.map((x) => [x.control, x.shift]));
  assert.deepEqual(by, { "note ch1 1": "both", "note ch1 2": "true", "note ch1 3": "false", "note ch16 50": "both" });
  assert.ok(one(recs([0x90, 1, 1])).every((x) => x.shift === null));
});

test("source_file lists every file a row came from, sorted and ;-joined", () => {
  const rows = census([
    { file: "z.jsonl", records: recs([0xb0, 6, 1]) },
    { file: "a.jsonl", records: recs([0xb0, 6, 2], [0xe0, 0, 64]) },
  ]);
  assert.deepEqual(rows.map((x) => [x.control, x.source_file, x.min, x.max]), [
    ["pb ch1", "a.jsonl", 8192, 8192],
    ["cc ch1 6", "a.jsonl;z.jsonl", 1, 2],
  ]);
});

test("parseCsv handles quotes, doubled quotes and commas inside quotes", () => {
  assert.deepEqual(parseCsv('a,"b,c","say ""hi""",\n1,2,3,4\n'), [["a", "b,c", 'say "hi"', ""], ["1", "2", "3", "4"]]);
});

// A 3-row MK2 extract: one control both maps have (ch1 note 10, i.e. MK2 channel 0), one only in the MK2
// (MK2 channel 5 CC 1), and a duplicate keyed row that collapses. The fixture's other rows are MK1-only.
const MK2_EXTRACT = [
  "section,djay_keyPath,channel,data,msgType,extra",
  "Deck 1,turntable1.play,0,10,1,",
  "Deck 1,turntable1.playShift,0,10,1,\"condition=a, b\"",
  "Mixer,mixer.crossfade,5,1,3,",
].join("\n") + "\n";

test("--diff prints rows only in the MK1 capture, only in the MK2 map, and in both, as CSV sorted like the census", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-"));
  const mk2 = join(dir, "mk2.csv");
  writeFileSync(mk2, MK2_EXTRACT);
  const r = run(["--diff", mk2, SMALL]);
  assert.equal(r.status, 0, r.stderr);
  const table = parseCsv(r.stdout);
  assert.deepEqual(table.shift(), ["diff", "status", "channel", "number", "mk1_control", "mk2_section", "mk2_keypaths", "same_kind"]);
  assert.deepEqual(DIFF_HEADER, ["diff", "status", "channel", "number", "mk1_control", "mk2_section", "mk2_keypaths", "same_kind"]);
  assert.deepEqual(table, [
    ["only-mk1", "E0", "1", "", "pb ch1", "", "", ""],
    ["both", "90", "1", "10", "note ch1 10", "Deck 1", "turntable1.play|turntable1.playShift", "true"],
    ["only-mk1", "90", "1", "11", "note ch1 11", "", "", ""],
    ["only-mk1", "B0", "2", "7", "cc ch2 7", "", "", ""],
    ["only-mk1", "B0", "2", "9", "cc ch2 9", "", "", ""],
    ["only-mk2", "B0", "6", "1", "", "Mixer", "mixer.crossfade", ""],
  ]);
});

test("--diff: kinds that differ say same_kind false, MK2 type 0 says unknown, a 14-bit pair matches on its LSB too", () => {
  const mk2 = readMk2(parseCsv([
    "section,djay_keyPath,channel,data,msgType,extra",
    "A,a.cc,0,6,3,", "B,b.note,0,6,1,", "U,u.x,0,0,0,", "P,p.lsb,0,41,3,",
  ].join("\n")));
  const rows = one(recs([0xb0, 6, 1], [0x90, 0, 1], [0xb0, 9, 1], [0xb0, 41, 1]));
  assert.deepEqual(diffCensus(rows, mk2).map((d) => [d.diff, d.status, d.number, d.mk1_control, d.mk2_keypaths, d.same_kind]), [
    ["both", "90", 0, "note ch1 0", "u.x", "unknown"],
    ["both", "B0", 6, "cc ch1 6", "a.cc", "true"],
    ["both", "B0", 6, "cc ch1 6", "b.note", "false"],
    ["both", "B0", 41, "cc ch1 9", "p.lsb", "true"],
  ]);
});

test("readMk2 refuses a CSV whose header or values are not the djay map's", () => {
  assert.throws(() => readMk2(parseCsv("a,b\n1,2\n")), /header/);
  assert.throws(() => readMk2(parseCsv("section,djay_keyPath,channel,data,msgType,extra\nS,,16,0,1,\n")), /line 2: channel/);
  assert.throws(() => readMk2(parseCsv("section,djay_keyPath,channel,data,msgType,extra\nS,,0,0,2,\n")), /line 2: msgType/);
  assert.throws(() => readMk2(parseCsv("section,djay_keyPath,channel,data,msgType,extra\nS,,0,0,constructor,\n")), /line 2: msgType/);
});

test("--diff against the real MK2 map: the platter's note 0 and CC 6 sit at MK2 numbers of the other kind", () => {
  const r = run(["--diff", "reference/rane-one-mk2-djay-midi-map.csv", PLATTER]);
  assert.equal(r.status, 0, r.stderr);
  const table = parseCsv(r.stdout);
  table.shift();
  // The MK2 map has channel 0 data 0 as a CC (libraryRotary) and data 6 as a note (loadTrack): the platter's
  // note 0 and CC 6 on channel 1 sit at the same numbers with the other kind.
  assert.deepEqual(table.filter((x) => x[0] === "both"), [
    ["both", "90", "1", "0", "note ch1 0", "Deck 1", "turntable1.libraryRotary", "false"],
    ["both", "B0", "1", "6", "cc ch1 6", "Deck 1", "turntable1.loadTrack", "false"],
  ]);
  assert.deepEqual(table.filter((x) => x[0] === "only-mk1").map((x) => x[4]), ["pb ch1"]);
  // The MK2 map has 595 rows in 195 distinct channel/data/msgType groups (awk, 2026-10-21); 2 of them match.
  assert.equal(table.filter((x) => x[0] === "only-mk2").length, 193);
});

test("--diff with no capture file diffs the committed MK1 map, the same as diffing its capture", () => {
  const fromMap = run(["--diff", "reference/rane-one-mk2-djay-midi-map.csv"]);
  assert.equal(fromMap.status, 0, fromMap.stderr);
  assert.match(fromMap.stderr, /reference\/rane-one-mk1-midi-map\.csv: 134 rows/);
  const fromCapture = run(["--diff", "reference/rane-one-mk2-djay-midi-map.csv", ...CENSUS_TAKES]);
  assert.equal(fromCapture.status, 0, fromCapture.stderr);
  assert.equal(fromMap.stdout, fromCapture.stdout);
  // readCensusCsv round-trips a census with a pair row (numbers and empty cells come back as numbers and null).
  const rows = one(recs([0xb1, 9, 1], [0xb1, 41, 2], [0xe0, 0, 64], [0x90, 3, 0]), { shift: { ch: 16, note: 50 } });
  assert.deepEqual(readCensusCsvRows(formatCsv(HEADER, rows, ["c"])), rows);
});

test("--diff --out writes the diff with its command and date in the first comment line, and keeps an existing file without --force", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-"));
  const out = join(dir, "diff.csv");
  const mk2 = "reference/rane-one-mk2-djay-midi-map.csv";
  let r = run(["--diff", mk2, SMALL, "--out", out, "--comment", "a note"]);
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(out, "utf8").split("\n");
  assert.match(lines[0], new RegExp(`^# rane-one-mk1-vs-mk2 · tools/census --diff ${mk2} ${SMALL} --out ${out} --comment 'a note' · \\d{4}-\\d{2}-\\d{2}$`));
  assert.equal(lines[1], "# a note");
  assert.equal(lines.slice(2).join("\n"), run(["--diff", mk2, SMALL]).stdout);
  assert.match(r.stderr, /^census: wrote .*diff\.csv: .*; diff: both \d+, only-mk1 \d+, only-mk2 \d+$/m);
  writeFileSync(out, "keep\n");
  r = run(["--diff", mk2, SMALL, "--out", out]);
  assert.equal(r.status, 1);
  assert.equal(readFileSync(out, "utf8"), "keep\n");
  r = run(["--diff", mk2, SMALL, "--out", out, "--force"]);
  assert.equal(r.status, 0, r.stderr);
});
