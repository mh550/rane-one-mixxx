// tools/wow-flutter measures the frequency deviation of a recorded test tone (spec §3: wow & flutter ≤ 0.1 %, D12).
// The tolerances are M3-03's; the signals come from tools/lib/test-audio.mjs, and every file goes to a temp dir.
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "wow-flutter algorithm".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeWav, encodeWav, decodeWav } from "../tools/lib/wav.mjs";
import { tone, dbToAmplitude } from "../tools/lib/test-audio.mjs";
import { analyze, highPass } from "../tools/lib/wow-flutter.mjs";

const dirs = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "wow-flutter-"));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "wow-flutter");
const RATE = 48000;
const A = dbToAmplitude(-6);

const sine = (opts) => tone({ rate: RATE, frames: Math.round((opts.seconds ?? 5) * RATE), freq: 1000, amplitude: A, ...opts });

// A tone whose instantaneous frequency is f(t) Hz, phase accumulated sample by sample.
function fromFreq(seconds, f) {
  const x = new Float64Array(Math.round(seconds * RATE));
  let phi = 0;
  for (let n = 0; n < x.length; n++) {
    x[n] = A * Math.sin(phi);
    phi += (2 * Math.PI * f(n / RATE)) / RATE;
  }
  return x;
}

function writeTone(x, { format = "pcm32", name = "tone.wav", channels = [x, x] } = {}) {
  const file = join(tempDir(), name);
  writeWav(file, { sampleRate: RATE, format, channels });
  return file;
}

const run = (args) => spawnSync(TOOL, args, { encoding: "utf8" });

const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what} ${v} not in [${lo}, ${hi}]`);

// --- The algorithm on synthetic tones (M3-03 step 1) ---

test("a clean 1 kHz tone: peak and RMS deviation below 0.01 %, mean 1000 Hz", () => {
  const r = analyze(sine({}), RATE);
  assert.equal(r.signal, true);
  assert.ok(r.peak_pct < 0.01, `peak ${r.peak_pct} %`);
  assert.ok(r.rms_pct < 0.01, `rms ${r.rms_pct} %`);
  assert.ok(Math.abs(r.mean_hz - 1000) < 0.01, `mean ${r.mean_hz} Hz`);
  assert.equal(r.dropouts, 0);
  // Crossings at 1 … 4999 ms, and at 0 when the DC removal leaves sample 0 just below zero: 4998 or 4999 cycles.
  between(r.cycles, 4998, 4999, "cycles");
});

test("a clean 1 kHz tone through 16-bit PCM: still below 0.01 %", () => {
  const w = decodeWav(encodeWav({ sampleRate: RATE, format: "pcm16", channels: [sine({})] }));
  const r = analyze(w.channels[0], RATE);
  assert.ok(r.peak_pct < 0.01 && r.rms_pct < 0.01, `peak ${r.peak_pct} %, rms ${r.rms_pct} %`);
});

test("0.1 % FM at 4 Hz: peak 0.085–0.115 %, RMS near 0.1/√2", () => {
  const r = analyze(sine({ fmDepth: 0.1, fmRate: 4 }), RATE);
  between(r.peak_pct, 0.085, 0.115, "peak %");
  between(r.rms_pct, 0.0707 * 0.95, 0.0707 * 1.05, "rms %");
  assert.ok(Math.abs(r.mean_hz - 1000) < 0.05, `mean ${r.mean_hz} Hz`);
  assert.equal(r.dropouts, 0);
});

test("0.5 % FM at 0.5 Hz over 10 s (slow wow, inside the 0.5 Hz band edge): peak 0.42–0.58 %", () => {
  const r = analyze(sine({ seconds: 10, fmDepth: 0.5, fmRate: 0.5 }), RATE);
  between(r.peak_pct, 0.42, 0.58, "peak %");
  assert.ok(Math.abs(r.mean_hz - 1000) < 0.5, `mean ${r.mean_hz} Hz`);
});

test("a 1010 Hz tone (constant pitch offset): deviation below 0.01 %, mean 1010 ± 0.5 Hz", () => {
  const r = analyze(sine({ freq: 1010 }), RATE);
  assert.ok(r.peak_pct < 0.01 && r.rms_pct < 0.01, `peak ${r.peak_pct} %, rms ${r.rms_pct} %`);
  assert.ok(Math.abs(r.mean_hz - 1010) <= 0.5, `mean ${r.mean_hz} Hz`);
});

test("a slow drift of the pitch (0.05 Hz, below the band) is removed, a 4 Hz flutter on top is kept", () => {
  const x = fromFreq(10, (t) => 1000 * (1 + 0.003 * Math.sin(2 * Math.PI * 0.05 * t) + 0.001 * Math.sin(2 * Math.PI * 4 * t)));
  const r = analyze(x, RATE);
  between(r.peak_pct, 0.085, 0.13, "peak %");
});

// Review M3-03 #1: a recording starts at any phase of the wow; the filter's edge padding must not add to the peak.
for (const [name, ph] of [["π/2", Math.PI / 2], ["π", Math.PI], ["3π/2", (3 * Math.PI) / 2]]) {
  test(`FM starting at phase ${name} (deviation not zero at t = 0): the same tolerances hold`, () => {
    const fast = analyze(fromFreq(5, (t) => 1000 * (1 + 0.001 * Math.sin(2 * Math.PI * 4 * t + ph))), RATE);
    between(fast.peak_pct, 0.085, 0.115, "0.1 % @ 4 Hz peak %");
    const slow = analyze(fromFreq(10, (t) => 1000 * (1 + 0.005 * Math.sin(2 * Math.PI * 0.5 * t + ph))), RATE);
    between(slow.peak_pct, 0.42, 0.58, "0.5 % @ 0.5 Hz peak %");
  });
}

test("the high-pass passes 4 Hz, keeps ≥ 97 % at 0.5 Hz and removes DC (zero phase, net gain |H|²)", () => {
  const fs = 1000;
  const amp = (f) => {
    const d = Float64Array.from({ length: 20 * fs }, (_, k) => 0.01 + Math.sin((2 * Math.PI * f * k) / fs));
    const y = highPass(d, fs);
    let m = 0;
    for (let k = 5 * fs; k < 15 * fs; k++) m = Math.max(m, Math.abs(y[k]));
    return m;
  };
  between(amp(4), 0.999, 1.001, "gain at 4 Hz");
  between(amp(0.5), 0.97, 0.98, "gain at 0.5 Hz");
  const flat = highPass(new Float64Array(5000).fill(0.02), fs);
  assert.ok(flat.every((v) => Math.abs(v) < 1e-12), "a constant comes out as 0, edges included");
});

// --- Dropouts (M3-03 step 3) ---

for (const [where, start] of [["at a zero crossing", 120000], ["in a positive half-cycle", 120007], ["in a negative half-cycle", 120030]]) {
  test(`1 ms of zeros at 2.5 s, ${where}: dropouts 1, not flutter`, () => {
    const x = sine({});
    x.fill(0, start, start + 48);
    const r = analyze(x, RATE);
    assert.equal(r.signal, true);
    assert.equal(r.dropouts, 1);
    assert.ok(r.peak_pct < 0.01 && r.rms_pct < 0.01, `peak ${r.peak_pct} %, rms ${r.rms_pct} %`);
    assert.ok(Math.abs(r.mean_hz - 1000) < 0.01, `mean ${r.mean_hz} Hz`);
  });
}

test("a level dip to 30 % for 3 ms is one dropout; two separate 1 ms gaps are two", () => {
  const dip = sine({});
  for (let n = 96000; n < 96144; n++) dip[n] *= 0.3;
  const r1 = analyze(dip, RATE);
  assert.equal(r1.dropouts, 1);
  assert.ok(r1.peak_pct < 0.01, `peak ${r1.peak_pct} %`);
  const two = sine({});
  two.fill(0, 100000, 100048);
  two.fill(0, 150000, 150048);
  assert.equal(analyze(two, RATE).dropouts, 2);
});

test("a dropout inside an FM tone is bridged, not flattened: 1 ms and 200 ms gaps keep the 0.1 % peak", () => {
  for (const len of [48, 9600]) {
    const x = sine({ fmDepth: 0.1, fmRate: 4 });
    x.fill(0, 120000, 120000 + len);
    const r = analyze(x, RATE);
    assert.equal(r.dropouts, 1, `${len} samples`);
    between(r.peak_pct, 0.085, 0.115, `peak % with a ${len}-sample gap`);
  }
});

// Review M3 #1: a full-level speed excursion over 5 % is flutter, never a dropout (it used to read 0.0000 %).
test("a speed step of +8 % for 50 ms or -5.5 % for 30 ms at full level is flutter: peak near the step, dropouts 0", () => {
  for (const [pct, ms] of [[8, 50], [-5.5, 30], [20, 100]]) {
    const r = analyze(fromFreq(10, (t) => 1000 * (t >= 5 && t < 5 + ms / 1000 ? 1 + pct / 100 : 1)), RATE);
    assert.equal(r.dropouts, 0, `${pct} % for ${ms} ms`);
    between(r.peak_pct, 0.9 * Math.abs(pct), 1.1 * Math.abs(pct), `${pct} % for ${ms} ms: peak %`);
  }
});

test("6 % flutter at 4 Hz reads about 6 %, not as dropouts", () => {
  const r = analyze(sine({ seconds: 10, fmDepth: 6, fmRate: 4 }), RATE);
  assert.equal(r.dropouts, 0);
  between(r.peak_pct, 5.4, 6.6, "peak %");
});

// Review M3 #2: the filter rings for about 1 s after its edges; slow wow (one per turn is 0.556 Hz at 33⅓ rpm) read
// 0.1055 % for 0.1 % when the statistics started 1 s in.
for (const fm of [0.5, 5 / 9]) {
  test(`0.1 % wow at ${fm.toFixed(3)} Hz over 30 s is not over-read at the edges: peak 0.095–0.100 %`, () => {
    for (const ph of [0, Math.PI / 2, Math.PI]) {
      const r = analyze(fromFreq(30, (t) => 1000 * (1 + 0.001 * Math.sin(2 * Math.PI * fm * t + ph))), RATE);
      between(r.peak_pct, 0.095, 0.1, `phase ${ph.toFixed(2)}: peak %`);
    }
  });
}

// Review M3-03 #2, #3: a real recording has a noise floor or silence before and after the tone.
test("2 s of ±1 LSB 16-bit noise before the tone: trimmed, not a dropout, and not `no signal`", () => {
  let seed = 1;
  const lsb = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % 3) - 1;
  const x = new Float64Array(7 * RATE);
  for (let n = 0; n < 2 * RATE; n++) x[n] = lsb() / 32768;
  x.set(sine({}), 2 * RATE);
  const w = decodeWav(encodeWav({ sampleRate: RATE, format: "pcm16", channels: [x] }));
  const r = analyze(w.channels[0], RATE);
  assert.equal(r.signal, true, r.reason);
  assert.equal(r.dropouts, 0);
  assert.ok(r.peak_pct < 0.01, `peak ${r.peak_pct} %`);
  between(r.cycles, 4997, 5000, "cycles of the tone only");
});

test("3 s of silence on both sides: the 1 s edge skip counts from the tone, so the peak doesn't grow", () => {
  const fm = sine({ seconds: 10, fmDepth: 0.1, fmRate: 4 });
  const x = new Float64Array(16 * RATE);
  x.set(fm, 3 * RATE);
  const alone = analyze(fm, RATE);
  const padded = analyze(x, RATE);
  assert.equal(padded.dropouts, 0);
  assert.ok(Math.abs(padded.peak_pct / alone.peak_pct - 1) < 0.002, `${padded.peak_pct} vs ${alone.peak_pct} %`);
  between(padded.worst.start_s, 4, 11, "worst window start, in file time");
});

// --- Worst window, no signal ---

test("worst 1-second window: flutter only after 3 s is found there, with its own peak and RMS", () => {
  const x = fromFreq(7, (t) => 1000 * (1 + (t < 3 ? 0 : 0.002 * Math.sin(2 * Math.PI * 4 * (t - 3)))));
  const r = analyze(x, RATE);
  between(r.worst.start_s, 3, 5, "worst window start s");
  assert.equal(Math.round(r.worst.start_s * 10), r.worst.start_s * 10, "on the 0.1 s hop");
  between(r.worst.peak_pct, 0.17, 0.23, "worst peak %");
  between(r.worst.rms_pct, 0.1414 * 0.9, 0.1414 * 1.1, "worst rms %");
  assert.ok(r.worst.rms_pct >= r.rms_pct);
});

test("silence, a -70 dBFS tone and a 2.5 s tone are no signal, never a crash", () => {
  for (const [what, x] of [
    ["silence", new Float64Array(5 * RATE)],
    ["empty", new Float64Array(0)],
    ["-70 dBFS", sine({}).map((v) => (v / A) * dbToAmplitude(-70))],
    ["2.5 s", sine({ seconds: 2.5 })],
  ]) {
    const r = analyze(x, RATE);
    assert.equal(r.signal, false, what);
    assert.equal(typeof r.reason, "string", what);
  }
});

test("the level gate ignores DC; a rate or tone too low to filter is no signal, never NaN", () => {
  const dcTone = sine({}).map((v) => 0.01 + (v / A) * dbToAmplitude(-75));
  const r1 = analyze(dcTone, RATE);
  assert.equal(r1.signal, false, "a -75 dBFS tone on 0.01 DC");
  assert.match(r1.reason, /dBFS, below -60/);
  assert.equal(analyze(sine({}), 1).signal, false, "rate 1 Hz");
  const low = tone({ rate: RATE, frames: 20 * RATE, freq: 10, amplitude: A });
  const r3 = analyze(low, RATE);
  assert.equal(r3.signal, false, "10 Hz tone");
  assert.match(r3.reason, /below 20 Hz/);
});

test("the reason for too little tone doesn't round 2.998 s up to the 3 s it needs", () => {
  const r = analyze(sine({ seconds: 3 }), RATE);
  assert.equal(r.signal, false);
  assert.match(r.reason, /^2\.99\d s of good cycles, need 3$/);
});

// --- The tool (M3-03 step 2) ---

test("tools/wow-flutter tone.wav prints mean Hz, peak %, RMS %, the worst 1 s window, dropouts and cycles", () => {
  const r = run([writeTone(sine({ fmDepth: 0.1, fmRate: 4 }))]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.match(r.stdout,
    /^mean 1000\.\d{3} Hz {2}peak 0\.(09|10|11)\d{2} % {2}rms 0\.0\d{3} % {2}worst 1 s @ \d+\.\d{2} s: peak 0\.\d{4} % rms 0\.\d{4} % {2}dropouts 0 {2}cycles 499[89]\n$/);
});

test("--json prints the same numbers as one JSON object", () => {
  const file = writeTone(sine({ fmDepth: 0.1, fmRate: 4 }));
  const r = run([file, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split("\n").length, 1, "one line");
  const j = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(j), ["signal", "mean_hz", "peak_pct", "rms_pct", "worst", "dropouts", "cycles", "size_from_eof"]);
  assert.deepEqual(Object.keys(j.worst), ["start_s", "peak_pct", "rms_pct"]);
  assert.equal(j.signal, true);
  assert.equal(j.size_from_eof, false);
  between(j.peak_pct, 0.085, 0.115, "peak %");
  const text = run([file]).stdout;
  assert.ok(text.includes(`peak ${j.peak_pct.toFixed(4)} %`), text);
  assert.ok(text.includes(`mean ${j.mean_hz.toFixed(3)} Hz`), text);
  assert.ok(text.includes(`@ ${j.worst.start_s.toFixed(2)} s`), text);
});

test("--channel picks the channel; the dropout file reports dropouts 1 from the tool", () => {
  const gap = sine({});
  gap.fill(0, 120000, 120048);
  const file = writeTone(gap, { channels: [new Float64Array(gap.length), gap] });
  const r0 = run([file]);
  assert.equal(r0.status, 1);
  assert.equal(r0.stdout, "no signal\n");
  const t1 = run([file, "--channel", "1", "--json"]);
  const r1 = JSON.parse(t1.stdout);
  assert.equal(r1.dropouts, 1);
  assert.ok(r1.peak_pct < 0.01);
  // Review M3 #1: the peak leaves the dropout out, so the tool says the measurement doesn't count (D12).
  assert.match(t1.stderr, /warning: 1 dropout\b.*excluded/);
  assert.equal(run([writeTone(sine({}))]).stderr, "");
  const bad = run([file, "--channel", "2"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /channel 2: the file has 2/);
});

test("silence: prints `no signal` (JSON: signal false) and exits 1", () => {
  const file = writeTone(new Float64Array(2 * RATE), { name: "silence.wav" });
  const t = run([file]);
  assert.equal(t.status, 1);
  assert.equal(t.stdout, "no signal\n");
  assert.match(t.stderr, /^wow-flutter: .*silence\.wav: /);
  const j = run([file, "--json"]);
  assert.equal(j.status, 1);
  assert.equal(JSON.parse(j.stdout).signal, false);
});

test("--expect-hz fails (exit 1) when the mean is more than 5 % off, after printing the result", () => {
  const file = writeTone(sine({ freq: 1010 }));
  assert.equal(run([file, "--expect-hz", "1000"]).status, 0);
  const off = run([file, "--expect-hz", "1350"]);
  assert.equal(off.status, 1);
  assert.match(off.stdout, /^mean 1010\.000 Hz/);
  assert.match(off.stderr, /mean 1010\.000 Hz is more than 5 % off --expect-hz 1350/);
});

test("a streamed header (size from EOF) is measured and warned about; a missing or broken file exits 1", () => {
  const buf = encodeWav({ sampleRate: RATE, format: "pcm16", channels: [sine({})] });
  const data = buf.indexOf("data");
  buf.writeUInt32LE(0xffffffff, data + 4);
  const dir = tempDir();
  writeFileSync(join(dir, "streamed.wav"), buf);
  const r = run([join(dir, "streamed.wav"), "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).size_from_eof, true);
  assert.match(r.stderr, /size read from the end of the file/);
  const missing = run([join(dir, "nope.wav")]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^wow-flutter: /);
  writeFileSync(join(dir, "junk.wav"), "not a wav");
  const junk = run([join(dir, "junk.wav")]);
  assert.equal(junk.status, 1);
  assert.match(junk.stderr, /not a RIFF file/);
  assert.equal(junk.stdout, "");
});

test("--help prints the options and exits 0", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^usage: tools\/wow-flutter /);
  for (const o of ["--channel", "--json", "--expect-hz"]) assert.ok(r.stdout.includes(o), o);
});
