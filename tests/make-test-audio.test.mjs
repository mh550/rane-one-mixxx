// tools/make-test-audio writes the 48 kHz WAV test signals M3 measures: a 1 kHz tone (optionally FM-modulated, for
// wow-and-flutter) and a click track. Every file goes to a temp dir; *.wav is gitignored.
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "make-test-audio".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readWav, decodeWav } from "../tools/lib/wav.mjs";
import { tone, clicks, dbToAmplitude } from "../tools/lib/test-audio.mjs";

// Every file the tests write goes under a temp dir, removed when the file's tests end.
const dirs = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "make-test-audio-"));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "make-test-audio");
const MINUS_6_DB = 10 ** (-6 / 20); // 0.50119

function run(args) {
  const dir = tempDir();
  const r = spawnSync(TOOL, args, { cwd: dir, encoding: args.includes("-") ? "buffer" : "utf8" });
  return { ...r, dir };
}

// Rising zero crossings x[i] < 0 ≤ x[i+1], at linearly interpolated times in samples.
function risingCrossings(x) {
  const t = [];
  for (let i = 0; i + 1 < x.length; i++) if (x[i] < 0 && x[i + 1] >= 0) t.push(i + x[i] / (x[i] - x[i + 1]));
  return t;
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

test("tone --seconds 5 --out tone.wav: 1 kHz sine at -6 dBFS, 48000 Hz, pcm32, stereo, 240000 frames", () => {
  const r = run(["tone", "--seconds", "5", "--out", "tone.wav"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "wrote tone.wav: 240000 frames, 48000 Hz, pcm32, 2 ch\n");
  assert.deepEqual(readdirSync(r.dir), ["tone.wav"]);
  const w = readWav(join(r.dir, "tone.wav"));
  assert.equal(w.sampleRate, 48000);
  assert.equal(w.format, "pcm32");
  assert.equal(w.channelCount, 2);
  assert.equal(w.frames, 240000);
  assert.deepEqual(w.channels[1], w.channels[0], "both channels identical");
  const p = peak(w.channels[0]);
  assert.ok(Math.abs(p / MINUS_6_DB - 1) < 0.01, `peak ${p} not within 1 % of ${MINUS_6_DB}`);
  const z = risingCrossings(w.channels[0]);
  assert.ok(Math.abs(z.length - 4999) <= 1, `${z.length} rising crossings in 5 s, expected 1 per ms`);
  const hz = (48000 * (z.length - 1)) / (z[z.length - 1] - z[0]);
  assert.ok(Math.abs(hz - 1000) < 0.01, `${hz} Hz`);
});

test("clicks --bpm 120 --seconds 5: one 1 ms click per beat, 10 in the file, at the peak level", () => {
  const r = run(["clicks", "--bpm", "120", "--seconds", "5"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "wrote ./clicks.wav: 240000 frames, 48000 Hz, pcm32, 2 ch\n");
  const w = readWav(join(r.dir, "clicks.wav"));
  assert.equal(w.frames, 240000);
  const x = w.channels[0];
  // Rising edges with x[-1] = 0: the first click starts at sample 0.
  const starts = [];
  const lengths = [];
  for (let i = 0; i < x.length; i++) {
    if (x[i] > 0 && (i === 0 || x[i - 1] <= 0)) starts.push(i);
    if (x[i] > 0 && (i + 1 === x.length || x[i + 1] <= 0)) lengths.push(i + 1 - starts[starts.length - 1]);
  }
  assert.equal(starts.length, 10);
  assert.deepEqual(starts, [...Array(10).keys()].map((k) => k * 24000), "a beat every 0.5 s from t = 0");
  assert.deepEqual(lengths, Array(10).fill(48), "each click is 1 ms = 48 samples");
  assert.ok(Math.abs(peak(x) / MINUS_6_DB - 1) < 0.01);
  assert.equal(x.filter((v) => v !== 0 && Math.abs(v / MINUS_6_DB - 1) > 1e-6).length, 0, "only silence and clicks");
  assert.deepEqual(w.channels[1], x);
});

test("--fm-depth 0.1 --fm-rate 4 modulates the tone frequency by ±0.1 % at 4 Hz", () => {
  const plain = run(["tone", "--seconds", "5", "--out", "plain.wav"]);
  const fm = run(["tone", "--seconds", "5", "--fm-depth", "0.1", "--fm-rate", "4", "--out", "fm.wav"]);
  assert.equal(fm.status, 0, fm.stderr);
  const zp = risingCrossings(readWav(join(plain.dir, "plain.wav")).channels[0]);
  const w = readWav(join(fm.dir, "fm.wav"));
  assert.equal(w.frames, 240000);
  const x = w.channels[0];
  const zf = risingCrossings(x);
  const diff = Math.abs(zf.length - zp.length) / zp.length;
  assert.ok(diff < 0.002, `FM tone has ${zf.length} crossings, plain ${zp.length}: ${(diff * 100).toFixed(3)} %`);
  assert.ok(Math.abs(peak(x) / MINUS_6_DB - 1) < 0.01, "FM keeps the level");

  // Per-cycle frequency swings ±0.1 % around 1 kHz, and its highest point recurs every 0.25 s (4 Hz).
  const f = [];
  for (let k = 0; k + 1 < zf.length; k++) f.push({ t: zf[k] / 48000, hz: 48000 / (zf[k + 1] - zf[k]) });
  const dev = f.map((c) => c.hz / 1000 - 1);
  const hi = Math.max(...dev);
  const lo = Math.min(...dev);
  assert.ok(hi > 0.00095 && hi < 0.00105, `max deviation ${(hi * 100).toFixed(4)} %`);
  assert.ok(lo < -0.00095 && lo > -0.00105, `min deviation ${(lo * 100).toFixed(4)} %`);
  const peaks = f.filter((c, k) => k > 0 && k + 1 < f.length && dev[k] > 0.00099).map((c) => c.t % 0.25);
  assert.ok(peaks.length >= 15, `${peaks.length} cycles near the top`);
  for (const ph of peaks) assert.ok(Math.abs(ph - 0.0625) < 0.01, `a frequency peak at phase ${ph} s of 0.25 s`);
});

test("the tone starts at phase 0, so the file begins without a click", () => {
  const x = tone({ rate: 48000, frames: 48, freq: 1000, amplitude: 0.5, fmDepth: 0.1, fmRate: 4 });
  assert.equal(x[0], 0);
  assert.ok(x[1] > 0 && x[1] < 0.07);
});

test("--out - writes the WAV to stdout and nothing to the directory", () => {
  const r = run(["tone", "--seconds", "0.5", "--out", "-"]);
  assert.equal(r.status, 0, String(r.stderr));
  assert.deepEqual(readdirSync(r.dir), []);
  const w = decodeWav(r.stdout);
  assert.equal(w.frames, 24000);
  assert.equal(w.sizeFromEof, false);
});

test("--rate, --format, --channels, --freq and --level-db are honoured", () => {
  const r = run(["tone", "--seconds", "1", "--rate", "44100", "--format", "pcm16", "--channels", "1", "--freq", "441",
    "--level-db", "-12", "--out", "x.wav"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "wrote x.wav: 44100 frames, 44100 Hz, pcm16, 1 ch\n");
  const w = readWav(join(r.dir, "x.wav"));
  assert.equal(w.channelCount, 1);
  assert.equal(w.format, "pcm16");
  assert.ok(Math.abs(peak(w.channels[0]) / dbToAmplitude(-12) - 1) < 0.01);
  assert.ok(Math.abs(risingCrossings(w.channels[0]).length - 440) <= 1);
  for (const format of ["pcm24", "float32"]) {
    const rf = run(["clicks", "--seconds", "1", "--format", format, "--out", "c.wav"]);
    assert.equal(rf.status, 0, rf.stderr);
    assert.equal(readWav(join(rf.dir, "c.wav")).format, format);
  }
});

test("frames are round(seconds · rate), and a click that would run past the end is left out", () => {
  const r = run(["clicks", "--seconds", "0.50001", "--bpm", "120", "--out", "c.wav"]);
  assert.equal(r.status, 0, r.stderr);
  const w = readWav(join(r.dir, "c.wav"));
  assert.equal(w.frames, 24000);
  const x = clicks({ rate: 48000, frames: 24040, bpm: 120, amplitude: 1 });
  assert.equal(x.filter((v) => v > 0).length, 48, "the click at 0.5 s would be 40 of 48 samples: not written");
});

test("--out - into a pipe that closes early fails with one line, and doesn't claim it wrote", () => {
  const r = spawnSync("sh", ["-c", `"${TOOL}" tone --seconds 1 --out - | head -c 100 > /dev/null`], { encoding: "utf8" });
  assert.match(r.stderr, /^make-test-audio: writing -: .*EPIPE/);
  assert.doesNotMatch(r.stderr, /wrote|\n {4}at /);
});

test("a failed write exits 1 with the reason", () => {
  const r = run(["tone", "--seconds", "1", "--out", "no/such/dir/x.wav"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^make-test-audio: writing no\/such\/dir\/x\.wav: /);
});

test("--help prints the options on stdout and exits 0", () => {
  const r = spawnSync(TOOL, ["--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^usage: tools\/make-test-audio /);
  for (const opt of ["--seconds", "--out", "--rate", "--format", "--channels", "--level-db", "--freq", "--fm-depth", "--fm-rate", "--bpm"]) {
    assert.ok(r.stdout.includes(opt), opt);
  }
});

test("*.wav stays gitignored", () => {
  assert.match(readFileSync(join(ROOT, ".gitignore"), "utf8"), /^\*\.wav$/m);
});
