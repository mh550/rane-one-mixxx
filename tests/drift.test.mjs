// tools/drift measures how far Mixxx's play position drifts from the platter over time (spec §3: < 10 ms over 5 min
// with the motor on). The logs are synthetic, written by these tests in the D11 telemetry format to a temp dir.
// Spec: docs/plans/2026-10-19-M3-measurement.md, sections "Telemetry format" and "drift".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTelemetry, parseRpm, analyzeDrift } from "../tools/lib/drift.mjs";

const dirs = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "drift-"));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "drift");
const TRACK_S = 360.123456; // exact track length in s (frames / rate)
const T0_US = 1_792_000_000_000_000; // a Date.now() * 1000 host time
const RPM = 100 / 3;
const TPR = 3600;

// mulberry32: a seeded PRNG so a lagged log is the same on every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// D11 lines at `hz` for `seconds`: the platter turns at exactly the nominal RPM, and Mixxx's position is the platter's
// plus driftMs(t) (positive = Mixxx ahead), minus a lag in ms (the per-buffer lag of playposition).
function makeLog({ seconds = 300, hz = 20, driftMs = () => 0, lagMs = () => 0, start_s = 12.5, extra = () => ({}) } = {}) {
  const lines = [];
  const n = Math.round(seconds * hz);
  for (let i = 0; i <= n; i++) {
    const t = i / hz;
    const ticks = Math.round((t * RPM * TPR) / 60);
    const trackS = start_s + (ticks / TPR) * (60 / RPM) + (driftMs(t) - lagMs(t)) / 1000;
    lines.push({
      t_us: T0_US + Math.round(t * 1e6), ticks: 1000 + ticks, timer: 5000 + Math.round(t * 2822400),
      playposition: trackS / TRACK_S, rate_ratio: 1, mode: "clock", ...extra(i, t),
    });
  }
  return lines;
}
const toText = (lines) => lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l)) + "\n").join("");

function writeLog(lines, name = "telemetry.jsonl") {
  const path = join(tempDir(), name);
  writeFileSync(path, toText(lines));
  return path;
}
const run = (args) => spawnSync(TOOL, args, { encoding: "utf8" });
const runJson = (path, more = []) => {
  const r = run([path, "--track-seconds", String(TRACK_S), "--json", ...more]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const analyzeLines = (lines, opts = {}) =>
  analyzeDrift(parseTelemetry(toText(lines), "t.jsonl").samples, { trackSeconds: TRACK_S, ticksPerRev: TPR, rpm: RPM, ...opts });

// Step 1 of M3-04: the three synthetic logs.
test("zero drift reports max |drift| below 0.1 ms and no jumps", () => {
  const s = runJson(writeLog(makeLog()), ["--ticks-per-rev", "3600", "--rpm", "33.333"]);
  assert.ok(s.max_ms < 0.1, `max ${s.max_ms}`);
  assert.ok(Math.abs(s.final_ms) < 0.1, `final ${s.final_ms}`);
  assert.ok(Math.abs(s.slope_ms_per_min) < 0.01, `slope ${s.slope_ms_per_min}`);
  assert.equal(s.jumps.length, 0);
  assert.equal(s.samples, 6001);
  assert.equal(s.span_s, 300);
});

test("10 ms accumulated linearly over 5 min reports final 10 ± 0.5 ms and slope 2 ± 0.1 ms/min", () => {
  const s = runJson(writeLog(makeLog({ driftMs: (t) => (10 * t) / 300 })));
  assert.ok(Math.abs(s.final_ms - 10) <= 0.5, `final ${s.final_ms}`);
  assert.ok(Math.abs(s.slope_ms_per_min - 2) <= 0.1, `slope ${s.slope_ms_per_min}`);
  assert.ok(Math.abs(s.max_ms - 10) <= 0.5, `max ${s.max_ms}`);
  assert.equal(s.jumps.length, 0);
});

test("a 50 ms jump at 120 s is one jump reported within 1 s of 120 s", () => {
  const s = runJson(writeLog(makeLog({ driftMs: (t) => (t >= 120 ? 50 : 0) })));
  assert.equal(s.jumps.length, 1, JSON.stringify(s.jumps));
  assert.ok(Math.abs(s.jumps[0].t_s - 120) <= 1, `jump at ${s.jumps[0].t_s}`);
  assert.ok(Math.abs(s.jumps[0].size_ms - 50) <= 1, `size ${s.jumps[0].size_ms}`);
  assert.ok(Math.abs(s.final_ms - 50) <= 0.5, `final ${s.final_ms}`);
});

test("Mixxx behind the platter gives negative drift and a negative jump", () => {
  const s = analyzeLines(makeLog({ driftMs: (t) => (t >= 100 ? -30 : 0) }));
  assert.ok(Math.abs(s.final_ms + 30) <= 0.5, `final ${s.final_ms}`);
  assert.equal(s.jumps.length, 1);
  assert.ok(s.jumps[0].size_ms < -29, `size ${s.jumps[0].size_ms}`);
});

// Sampling lag (plan § Telemetry format): playposition lags its sample by 0 to 1 buffer.
for (const seed of [1, 2, 3, 4, 5]) {
  test(`the jump log with a random 0–21 ms playposition lag still gives exactly one jump within 1 s (seed ${seed})`, () => {
    const r = rng(seed);
    const s = analyzeLines(makeLog({ driftMs: (t) => (t >= 120 ? 50 : 0), lagMs: () => 21 * r() }));
    assert.equal(s.jumps.length, 1, JSON.stringify(s.jumps));
    assert.ok(Math.abs(s.jumps[0].t_s - 120) <= 1, `jump at ${s.jumps[0].t_s}`);
  });
}

test("the zero-drift log with that lag reports noise_ms > 1, and without it noise_ms is about 0", () => {
  const r = rng(7);
  const lagged = analyzeLines(makeLog({ lagMs: () => 21 * r() }));
  assert.ok(lagged.noise_ms > 1, `noise ${lagged.noise_ms}`);
  assert.equal(lagged.jumps.length, 0);
  // A lagged first sample doesn't offset the whole series: drift starts near 0.
  assert.ok(Math.abs(lagged.series[0].drift_ms) < 3, `first ${lagged.series[0].drift_ms}`);
  assert.ok(analyzeLines(makeLog()).noise_ms < 0.01);
});

test("--rpm 33.333 on a log made with 100/3 gives max < 0.1 ms (it means exactly 100/3)", () => {
  const path = writeLog(makeLog());
  for (const rpm of ["33", "33.3", "33.33", "33.333", "100/3"]) {
    const s = runJson(path, ["--rpm", rpm]);
    assert.ok(s.max_ms < 0.1, `--rpm ${rpm}: max ${s.max_ms}`);
  }
  // A literal 1.0e-5-low RPM would read as 3 ms of fake drift over 5 min.
  const literal = analyzeLines(makeLog(), { rpm: 33.333 });
  assert.ok(literal.max_ms > 2.5 && literal.max_ms < 3.5, `literal max ${literal.max_ms}`);
});

test("parseRpm: the 33⅓ spellings are exactly 100/3, 45 is 45, other positive numbers are taken as given", () => {
  for (const s of ["33", "33.0", "33.00", "33.3", "33.33", "33.333", "33.3333", "33.30", "33.330", "100/3"]) assert.equal(parseRpm(s), 100 / 3, s);
  assert.equal(parseRpm("45"), 45);
  assert.equal(parseRpm("78.26"), 78.26);
  for (const s of ["0", "-33", "x", "", "1e2", "33.34/1", "33.", "Infinity"]) assert.equal(parseRpm(s), null, s);
});

test("--smooth-ms 0 turns smoothing off: drift is raw_ms relative to the first sample", () => {
  const lines = makeLog({ seconds: 10, driftMs: (t) => (t >= 5 ? 50 : 0) });
  const s = analyzeLines(lines, { smoothMs: 0 });
  assert.equal(s.series[0].drift_ms, 0);
  assert.ok(Math.abs(s.series.at(-1).drift_ms - 50) < 0.1);
  assert.equal(s.jumps.length, 1);
  assert.ok(Math.abs(s.jumps[0].t_s - 5) <= 0.05, `jump at ${s.jumps[0].t_s}`);
});

test("the summary reports samples, span, mean rate_ratio, mode changes and the options used", () => {
  const lines = makeLog({ seconds: 10, extra: (i) => ({ mode: i >= 50 && i < 80 ? "platter" : "clock", rate_ratio: i % 2 ? 1.01 : 0.99 }) });
  const s = analyzeLines(lines);
  assert.equal(s.samples, 201);
  assert.equal(s.span_s, 10);
  assert.ok(Math.abs(s.mean_rate_ratio - 1) < 1e-3, `${s.mean_rate_ratio}`);
  assert.equal(s.mode_changes, 2);
  assert.equal(s.t_backsteps, 0);
});

// Step 2: the command line.
test("the text summary prints max, final and slope (and noise, jumps, samples)", () => {
  const r = run([writeLog(makeLog({ driftMs: (t) => (t >= 120 ? 50 : 0) })), "--track-seconds", String(TRACK_S),
    "--ticks-per-rev", "3600", "--rpm", "33.333"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^max 50\.\d{3} ms {2}final 50\.\d{3} ms {2}slope -?\d+\.\d{3} ms\/min {2}noise \d+\.\d{3} ms {2}jumps 1$/m);
  assert.match(r.stdout, /^samples 6001 {2}span 300\.00 s {2}mean rate_ratio 1\.0000 {2}mode changes 0 {2}t_backsteps 0$/m);
  assert.match(r.stdout, /^jump @ 1[12]\d\.\d{2} s: \+50\.\d ms$/m);
  assert.equal(r.stderr, "");
});

test("--csv writes a t_us,drift_ms header and one smoothed row per sample", () => {
  const lines = makeLog({ seconds: 5, driftMs: (t) => 2 * t });
  const r = run([writeLog(lines), "--track-seconds", String(TRACK_S), "--csv"]);
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.trimEnd().split("\n");
  assert.equal(rows[0], "t_us,drift_ms");
  assert.equal(rows.length, lines.length + 1);
  for (const [i, row] of rows.slice(1).entries()) assert.match(row, /^\d+,-?\d+\.\d{3}$/, `row ${i + 1}: ${row}`);
  assert.equal(rows[1].split(",")[0], String(T0_US));
  const last = Number(rows.at(-1).split(",")[1]);
  // 10 ms at 5 s, less 0.5 ms (the centred median at the end looks back 0.25 s) and the 1 ms baseline (the first
  // second's median, at 0.5 s).
  assert.ok(Math.abs(last - 8.5) < 0.1, `last ${last}`);
});

// Step 3: the D11 format, and the errors that name a line.
for (const key of ["ticks", "playposition", "t_us", "timer", "rate_ratio", "mode"]) {
  test(`a line missing "${key}" is rejected with its line number, exit 1`, () => {
    const lines = makeLog({ seconds: 2 });
    delete lines[11][key];
    const path = writeLog(lines);
    const r = run([path, "--track-seconds", String(TRACK_S)]);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, new RegExp(`^drift: ${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:12: missing "${key}"$`, "m"), r.stderr);
  });
}

test("wrong types, non-JSON, blank lines and bad optional keys name their line", () => {
  const bad = [
    [{ ticks: 1.5 }, /:3: "ticks" must be an integer/],
    [{ ticks: "12" }, /:3: "ticks" must be an integer/],
    [{ timer: null }, /:3: "timer" must be an integer/],
    [{ t_us: -1 }, /:3: "t_us" must be an integer ≥ 0/],
    [{ playposition: null }, /:3: "playposition" must be a finite number/],
    [{ rate_ratio: "1" }, /:3: "rate_ratio" must be a finite number/],
    [{ mode: "scratch" }, /:3: "mode" must be "clock" or "platter"/],
    [{ deck: 3 }, /:3: "deck" must be 1 or 2/],
    [{ duration: 0 }, /:3: "duration" must be a positive number/],
  ];
  for (const [patch, re] of bad) {
    const lines = makeLog({ seconds: 1 });
    Object.assign(lines[2], patch);
    assert.throws(() => parseTelemetry(toText(lines), "t.jsonl"), re, JSON.stringify(patch));
  }
  const lines = makeLog({ seconds: 1 });
  assert.throws(() => parseTelemetry(toText([...lines.slice(0, 4), "{not json", ...lines.slice(4)]), "t.jsonl"), /^Error: t\.jsonl:5: not JSON$/);
  assert.throws(() => parseTelemetry(toText([...lines.slice(0, 4), "[1]"]), "t.jsonl"), /t\.jsonl:5: not a JSON object/);
  assert.throws(() => parseTelemetry(toText(lines.slice(0, 4)) + "\n" + toText(lines.slice(4)), "t.jsonl"), /t\.jsonl:5: blank line/);
  assert.throws(() => parseTelemetry(toText(lines.slice(0, 4)) + " \r\n" + toText(lines.slice(4)), "t.jsonl"), /t\.jsonl:5: blank line/);
});

test("unknown keys are ignored, a last line without its newline is read, and a UTF-8 BOM or CRLF is accepted", () => {
  const lines = makeLog({ seconds: 1, extra: () => ({ buffer_ms: 21.3, note: "x" }) });
  const { samples } = parseTelemetry(toText(lines).slice(0, -1), "t.jsonl");
  assert.equal(samples.length, lines.length);
  assert.equal(parseTelemetry("\ufeff" + toText(lines).replaceAll("\n", "\r\n"), "t.jsonl").samples.length, lines.length);
});

test("a backward clock step is one warning and t_backsteps 1: later lines keep their spacing", () => {
  const lines = makeLog({ seconds: 10 });
  for (const l of lines.slice(100)) l.t_us -= 400_000; // the wall clock steps back 400 ms at 5 s (NTP)
  const path = writeLog(lines);
  const s = runJson(path);
  assert.equal(s.t_backsteps, 1);
  assert.equal(s.span_s, 9.95); // line 101 is clamped onto line 100, so one 50 ms interval is lost
  assert.ok(s.max_ms < 0.1, `max ${s.max_ms}`);
  const r = run([path, "--track-seconds", String(TRACK_S)]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "drift: warning: " + path + ":101: t_us goes back 350000 µs; clamped to the line before\n");
  const csv = run([path, "--track-seconds", String(TRACK_S), "--csv"]).stdout.trimEnd().split("\n").map((row) => Number(row.split(",")[0]));
  assert.equal(csv[101], csv[100]);
  assert.equal(csv.at(-1) - csv[101], lines.at(-1).t_us - lines[100].t_us);
});

test("a jump after a clock step is reported at its time since the start, not shifted by the step", () => {
  const lines = makeLog({ driftMs: (t) => (t >= 120 ? 50 : 0) });
  for (const l of lines.slice(2000)) l.t_us -= 400_000; // at 100 s
  const s = analyzeLines(lines);
  assert.equal(s.t_backsteps, 1);
  assert.equal(s.jumps.length, 1);
  assert.ok(Math.abs(s.jumps[0].t_s - 120) <= 0.1, `jump at ${s.jumps[0].t_s}`);
});

test("a stale first or last line (25 ms lag) is not a jump: the ends need half a window each side", () => {
  for (const i of [0, 6000]) {
    const s = analyzeLines(makeLog({ lagMs: (t) => (Math.round(t * 20) === i ? 25 : 0) }));
    assert.deepEqual(s.jumps, [], `line ${i + 1}`);
  }
  // Nor is the lag the plan expects (0–21 ms), anywhere in the log. (A 0–43 ms lag also gives false jumps mid-log
  // with the 1 s window: that needs a larger --smooth-ms, see the plan's "As built".)
  for (let seed = 1; seed <= 10; seed++) {
    const r = rng(100 + seed);
    const s = analyzeLines(makeLog({ lagMs: () => 21 * r() }));
    assert.deepEqual(s.jumps, [], `seed ${100 + seed}`);
  }
});

test("the running medians match a brute-force median on uneven spacing and repeated t_us", () => {
  const med = (a) => {
    const x = [...a].sort((p, q) => p - q);
    const m = x.length >> 1;
    return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
  };
  for (const [seed, smoothMs] of [[11, 1000], [12, 250], [13, 100]]) {
    const r = rng(seed);
    const samples = [];
    let t_us = T0_US, ticks = 0;
    for (let i = 0; i < 400; i++) {
      t_us += r() < 0.1 ? 0 : Math.round(1000 + 80000 * r());
      ticks += Math.round(200 * r());
      samples.push({ line: i + 1, t_us, ticks, playposition: 0.1 + r() * 1e-4 + ticks / 1e6, rate_ratio: 1, mode: "clock", deck: 1, backstep: false });
    }
    const s = analyzeDrift(samples, { trackSeconds: 100, ticksPerRev: 3600, rpm: RPM, smoothMs });
    const t = samples.map((x) => x.t_us - samples[0].t_us);
    const raw = samples.map((x) => 1000 * ((x.playposition - samples[0].playposition) * 100 - ((x.ticks - samples[0].ticks) / 3600) * 1.8));
    const S = smoothMs * 1000;
    const base = med(raw.filter((_, j) => t[j] < S || j === 0));
    for (let i = 0; i < samples.length; i++) {
      const want = med(raw.filter((_, j) => t[j] >= t[i] - S / 2 && t[j] <= t[i] + S / 2)) - base;
      assert.ok(Math.abs(s.series[i].drift_ms - want) < 1e-9, `seed ${seed} i ${i}: ${s.series[i].drift_ms} vs ${want}`);
    }
  }
});

test("--deck picks that deck's lines (no deck key means deck 1)", () => {
  const d1 = makeLog({ seconds: 10 });
  const d2 = makeLog({ seconds: 10, driftMs: (t) => 3 * t, extra: () => ({ deck: 2 }) });
  const mixed = d1.flatMap((l, i) => [l, d2[i]]);
  const path = writeLog(mixed);
  const s1 = runJson(path);
  const s2 = runJson(path, ["--deck", "2"]);
  assert.equal(s1.samples, d1.length);
  assert.ok(s1.max_ms < 0.1);
  // 30 ms at 10 s, less 0.75 ms (the end's centred median) and the 1.5 ms baseline (as in the --csv test).
  assert.ok(Math.abs(s2.final_ms - 27.75) < 0.2, `deck 2 final ${s2.final_ms}`);
});

// Review M3 #3: each deck's clock is checked on its own; deck 2 stamped 1 ms before deck 1 isn't a clock step.
test("deck 2 lines stamped just before deck 1's are not backsteps and don't stretch deck 1's time", () => {
  const d1 = makeLog({ seconds: 300, driftMs: (t) => (10 * t) / 300 });
  const d2 = makeLog({ seconds: 300, extra: () => ({ deck: 2 }) });
  for (const l of d2) l.t_us -= 1000;
  const s = runJson(writeLog(d1.flatMap((l, i) => [l, d2[i]])));
  assert.equal(s.t_backsteps, 0);
  assert.equal(s.span_s, 300);
  assert.ok(Math.abs(s.slope_ms_per_min - 2) < 0.02, `slope ${s.slope_ms_per_min}`);
  const r = run([writeLog(d1.flatMap((l, i) => [l, d2[i]]), "b.jsonl"), "--track-seconds", String(TRACK_S)]);
  assert.equal(r.stderr, "");
});

test("a duration more than 1 ms off --track-seconds is a warning, and --track-seconds is used", () => {
  const path = writeLog(makeLog({ seconds: 10, extra: () => ({ duration: TRACK_S + 0.5 }) }));
  const r = run([path, "--track-seconds", String(TRACK_S), "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^drift: warning: .*:1: duration 360\.623456 s differs from --track-seconds 360\.123456 s by 500\.000 ms; using --track-seconds$/m);
  assert.ok(JSON.parse(r.stdout).max_ms < 0.1);
  const ok = run([writeLog(makeLog({ seconds: 10, extra: () => ({ duration: TRACK_S + 0.0005 }) })), "--track-seconds", String(TRACK_S)]);
  assert.equal(ok.stderr, "");
});

test("fewer than 2 lines for the deck, an empty file or a missing file is exit 1", () => {
  const one = run([writeLog(makeLog({ seconds: 1 }).slice(0, 1)), "--track-seconds", "100"]);
  assert.equal(one.status, 1);
  assert.match(one.stderr, /1 line for deck 1; drift needs at least 2/);
  const none = run([writeLog(makeLog({ seconds: 1 })), "--track-seconds", "100", "--deck", "2"]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /0 lines for deck 2/);
  const empty = run([writeLog([]), "--track-seconds", "100"]);
  assert.equal(empty.status, 1);
  const missing = run([join(tempDir(), "nope.jsonl"), "--track-seconds", "100"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^drift: .*nope\.jsonl: ENOENT/m);
});

test("analyzeDrift handles a 1 kHz log quickly (sorted sliding windows)", () => {
  const lines = makeLog({ seconds: 300, hz: 1000, driftMs: (t) => (t >= 120 ? 50 : 0) });
  const samples = parseTelemetry(toText(lines), "t.jsonl").samples;
  const t0 = performance.now();
  const s = analyzeDrift(samples, { trackSeconds: TRACK_S, ticksPerRev: TPR, rpm: RPM });
  const ms = performance.now() - t0;
  assert.equal(s.jumps.length, 1);
  assert.ok(Math.abs(s.jumps[0].t_s - 120) <= 1);
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});
