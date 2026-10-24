// tools/platter-run runs a platter capture through the whole pure core (decoder → speed estimator → state machine,
// a heartbeat every 20 ms of t_us) and prints the state timeline (M4-07). The real quick capture must give what
// Michael did at the controller: hand turns forward (2-8 s) and back (9-15 s) with the motor off, note 0 ch 1 pressed
// at 19.236 s (Play, verified on the census in M5-05), untouched 20-36 s, the record held 38-41 s, released, pressed again at 44.670 s.
// Spec: docs/plans/2026-10-19-M4-platter-core.md, Real-capture check; docs/research/2026-10-19-quick-capture-analysis.md.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonl, formatLine, toRecord } from "../tools/lib/jsonl.mjs";
import { loadPlatter, QUICK_CAPTURE } from "./helpers/load-platter.mjs";
import { synthDir } from "./helpers/synth.mjs";
import { runCore, timeline, glitches, parseExpected, HEARTBEAT_US } from "../tools/lib/platter-run.mjs";
import { parseRunArgs, platterRun } from "../tools/lib/platter-run-cli.mjs";
import { TAKES, CENSUS_DIR } from "../tools/lib/platter-run-all.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "platter-run");
const CAPTURE = QUICK_CAPTURE;
const dir = mkdtempSync(join(tmpdir(), "platter-run-"));
const synth = synthDir("platter-run-synth-");
after(() => {
  rmSync(dir, { recursive: true, force: true });
  synth.cleanup();
});

const P = loadPlatter();
const run = runCore(P, readJsonl(CAPTURE));
const S = 1e6;
const within = (from, to) => run.updates.filter((u) => u.t >= from * S && u.t < to * S);

test("HEARTBEAT_US is the 20 ms the glue and run-core use", () => {
  assert.equal(HEARTBEAT_US, 20000);
});

test("real capture: the decoder sees all 29,323 pairs and the note-0 presses at 19.236 s and 44.670 s", () => {
  assert.equal(run.decoderStats.samples, 29323);
  assert.equal(run.decoderStats.orphanPitchBends, 0);
  assert.deepEqual(run.presses.map((p) => [p.t_us, p.ms]), [[19236000, 95], [44670000, 110]]);
  assert.equal(run.stateStats.malformed, 0);
});

test("real capture: scratching with a positive ratio on every update in 3-7 s (hand forward, motor off)", () => {
  const us = within(3, 7);
  assert.ok(us.length > 1000, `${us.length} updates`);
  for (const u of us) {
    assert.equal(u.state, "scratching", `${u.t} µs`);
    assert.ok(u.ratio > 0, `${u.t} µs: ratio ${u.ratio}`);
    assert.equal(u.expectedRatio, 0);
  }
});

test("real capture: scratching with a negative ratio on every update in 10-14 s (hand back, motor off)", () => {
  const us = within(10, 14);
  assert.ok(us.length > 1000, `${us.length} updates`);
  for (const u of us) {
    assert.equal(u.state, "scratching", `${u.t} µs`);
    assert.ok(u.ratio < 0, `${u.t} µs: ratio ${u.ratio}`);
  }
});

test("real capture: motor_at_speed from no later than 21 s to 36 s, ratio 1.00 ± 0.01, no control flip", () => {
  const entry = run.updates.findIndex((u) => u.t >= 19236000 && u.state === "motor_at_speed");
  assert.ok(entry >= 0 && run.updates[entry].t <= 21 * S, `entered at ${run.updates[entry]?.t} µs`);
  const us = run.updates.slice(entry).filter((u) => u.t <= 36 * S);
  assert.ok(us.length > 16000, `${us.length} updates`);
  for (const u of us) {
    assert.equal(u.state, "motor_at_speed", `${u.t} µs`);
    assert.equal(u.control, "clock", `${u.t} µs`);
    assert.ok(Math.abs(u.ratio - 1) <= 0.01, `${u.t} µs: ratio ${u.ratio}`);
  }
});

test("real capture: held or stopped on every update in 38.5-40.5 s (the record held still, motor on)", () => {
  const us = within(38.5, 40.5);
  assert.ok(us.length >= 100, `${us.length} updates`); // heartbeats: the held record sends only ~16 samples/s
  for (const u of us) assert.ok(u.state === "held" || u.state === "stopped", `${u.t} µs: ${u.state}`);
});

test("real capture: motor_at_speed again by 42.5 s after the release, through to the second press", () => {
  const back = run.updates.find((u) => u.t > 40.5 * S && u.state === "motor_at_speed");
  assert.ok(back && back.t <= 42.5 * S, `back at ${back?.t} µs`);
  for (const u of run.updates.filter((x) => x.t >= back.t && x.t < 44670000)) {
    assert.equal(u.state, "motor_at_speed", `${u.t} µs`);
  }
});

test("real capture: stopped on every update after 46 s (motor stopped by the second press)", () => {
  const us = run.updates.filter((u) => u.t > 46 * S);
  assert.ok(us.length > 100, `${us.length} updates`);
  for (const u of us) {
    assert.equal(u.state, "stopped", `${u.t} µs`);
    assert.equal(u.expectedRatio, 0);
  }
});

test("real capture: no control flip lasting under 20 ms", () => {
  assert.deepEqual(glitches(timeline(run)), []);
});

test("timeline: one entry per state change (the first update included) and one per expectedRatio change", () => {
  const tl = timeline(run);
  const states = tl.filter((c) => c.kind === "state");
  assert.equal(states[0].from, null);
  assert.equal(states[0].state, "stopped");
  for (let i = 1; i < states.length; i++) assert.equal(states[i].from, states[i - 1].state);
  // Every state change in the updates appears, at the update's time, with that update's ratio.
  const changes = run.updates.filter((u, i) => i === 0 || u.state !== run.updates[i - 1].state);
  assert.deepEqual(states.map((c) => [c.t_us, c.state, c.ratio]), changes.map((u) => [u.t, u.state, u.ratio]));
  assert.deepEqual(tl.filter((c) => c.kind === "expected").map((c) => [c.t_us, c.expectedRatio]),
    [[19236000, 1], [44670000, 0]]);
  assert.deepEqual(tl.filter((c) => c.kind === "press").map((c) => [c.t_us, c.ms]), [[19236000, 95], [44670000, 110]]);
  for (let i = 1; i < tl.length; i++) assert.ok(tl[i].t_us >= tl[i - 1].t_us, "in time order");
});

test("timeline: at one time the press comes first, then the expectedRatio change, then the state change", () => {
  const u = { t: 5000, ticks: 0, ratio: 0, timed: false, state: "stopped", control: "clock" };
  const tl = timeline({ updates: [u], presses: [{ t_us: 5000, ms: 95, at: 0 }],
    expectedChanges: [{ t_us: 5000, e: 1, source: "press", at: 0 }] });
  assert.deepEqual(tl.map((c) => c.kind), ["press", "expected", "state"]);
});

test("timeline: a sample before the press in the same millisecond keeps its place before the press", () => {
  // The capture at 44.670 s: CC 6, pitch bend, then the note-on, all at 44670000 µs.
  const u = (state) => ({ t: 5000, ticks: 0, ratio: 0, timed: false, state, control: "clock" });
  const tl = timeline({ updates: [u("stopped"), u("motor_at_speed")], presses: [{ t_us: 5000, ms: 95, at: 1 }],
    expectedChanges: [{ t_us: 5000, e: 1, source: "press", at: 1 }] });
  assert.deepEqual(tl.map((c) => c.state ?? c.kind), ["stopped", "press", "expected", "motor_at_speed"]);
});

test("a change at a heartbeat's time applies after that heartbeat, from presses and from --expected alike", () => {
  const pair = (t_us, cc, pb) => [formatLine(toRecord({ status: 0xb0, data: [6, cc] }, t_us)),
    formatLine(toRecord({ status: 0xe0, data: [pb & 0x7f, pb >> 7] }, t_us))];
  const base = [...pair(0, 0, 0), ...pair(30000, 1, 3000), ...pair(50000, 2, 6000)];
  const press = formatLine(toRecord({ status: 0x90, data: [0, 127] }, 20000));
  const parse = (lines) => lines.join("").trimEnd().split("\n").map((l) => JSON.parse(l));
  const byPress = runCore(P, parse([...base.slice(0, 2), press, ...base.slice(2)]));
  const byOption = runCore(P, parse(base), { expected: [{ t_us: 20000, e: 1 }] });
  const es = (r) => r.updates.map((x) => [x.t, x.heartbeat, x.expectedRatio]);
  assert.deepEqual(es(byPress), es(byOption));
  assert.deepEqual(es(byPress).find((x) => x[0] === 20000), [20000, true, 0]);
  assert.deepEqual(es(byPress).find((x) => x[0] === 40000), [40000, true, 1]);
});

test("glitches: a control flip that flips back within 20 ms is listed; a state change under one control is not", () => {
  const s = (t_us, state, control) => ({ kind: "state", t_us, state, control, ratio: 0 });
  const tl = [s(0, "stopped", "clock"), s(1000, "motor_at_speed", "clock"), s(50000, "scratching", "platter"),
    s(55000, "held", "platter"), s(65000, "settling", "platter"), s(69999, "motor_at_speed", "clock"),
    s(200000, "scratching", "platter"), { kind: "press", t_us: 210000 }, s(220000, "motor_at_speed", "clock")];
  assert.deepEqual(glitches(tl), [{ t_us: 50000, ms: 19.999, from: "clock", to: "platter" }]);
  assert.deepEqual(glitches(tl, 20001), [
    { t_us: 50000, ms: 19.999, from: "clock", to: "platter" },
    { t_us: 200000, ms: 20, from: "clock", to: "platter" },
  ]);
});

test("parseExpected reads <seconds>:<ratio>,… in rising time (the ratio may be negative), and refuses anything else", () => {
  assert.deepEqual(parseExpected("0:0,19.236:1,44.67:0"),
    [{ t_us: 0, e: 0 }, { t_us: 19236000, e: 1 }, { t_us: 44670000, e: 0 }]);
  assert.deepEqual(parseExpected("1.5:1.08"), [{ t_us: 1500000, e: 1.08 }]);
  // D29: a signed ratio is the motor reversed (deck 1's reverse pad in census 15 and 17).
  assert.deepEqual(parseExpected("0:0,1.773677:-1,9:-.5"),
    [{ t_us: 0, e: 0 }, { t_us: 1773677, e: -1 }, { t_us: 9000000, e: -0.5 }]);
  assert.deepEqual(parseExpected("0:-0"), [{ t_us: 0, e: 0 }]);
  assert.ok(Object.is(parseExpected("0:-0")[0].e, 0), "-0 reads as 0");
  for (const bad of ["", "1", "1:", ":1", "1:x", "x:1", "1:--1", "1:+1", "1:-", "-1:1", "2:1,1:0", "1:1,1:0", "1:1,",
    "1e3:1", "1:Infinity", "1:-Infinity", "1:1:1"]) {
    assert.equal(parseExpected(bad), null, bad);
  }
});

test("--expected overrides the presses: with the motor never on, the untouched phase reads as scratching", () => {
  const r = runCore(P, readJsonl(CAPTURE), { expected: [{ t_us: 0, e: 0 }] });
  assert.ok(r.updates.every((u) => u.expectedRatio === 0));
  assert.equal(r.updates.find((u) => u.t >= 30 * S).state, "scratching");
  assert.ok(r.updates.every((u) => u.state !== "motor_at_speed"));
});

test("--expected changes apply at their time: the motor phase reads as motor_at_speed soon after 30 s", () => {
  const r = runCore(P, readJsonl(CAPTURE), { expected: [{ t_us: 0, e: 0 }, { t_us: 30 * S, e: 1 }] });
  assert.deepEqual(r.expectedChanges.map(({ t_us, e, source }) => ({ t_us, e, source })),
    [{ t_us: 30 * S, e: 1, source: "option" }]); // 0 at 0 s changes nothing
  assert.equal(r.updates.find((u) => u.t >= 29 * S).state, "scratching");
  const back = r.updates.find((u) => u.t >= 30 * S && u.state === "motor_at_speed");
  assert.ok(back && back.t <= 30.5 * S, `motor_at_speed at ${back?.t} µs`);
});

test("runCore passes the decoder's untrusted flag on (D24): an 80 ms host stall leaves the track on the clock", () => {
  const recs = readJsonl(synth.generate({ rpm: 33.333, seed: 8, segments: [
    { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "stall-burst", stallMs: 80, ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
  ] }));
  const r = runCore(P, recs, { expected: [{ t_us: 0, e: 1 }] });
  assert.equal(r.updates.filter((u) => u.untrusted).length, 1);
  assert.equal(r.stateStats.transitions["motor_at_speed>held"], 1, "the stall takes over");
  const first = r.updates.find((u) => u.state === "motor_at_speed");
  const last = r.updates[r.updates.length - 1];
  assert.equal(last.state, "motor_at_speed");
  const off = last.position - first.position - ((last.t - first.t) / S) * P.DEFAULTS.TICKS_PER_REV * (100 / 3) / 60;
  assert.ok(Math.abs(off) <= 3, `the track ends ${off} ticks off the clock`);
});

test("tools/platter-run prints the timeline; --json prints one object per change, the same entries", () => {
  const text = spawnSync(TOOL, [CAPTURE], { encoding: "utf8" });
  assert.equal(text.status, 0, text.stderr);
  const tl = timeline(run);
  const lines = text.stdout.split("\n");
  for (const c of tl.filter((x) => x.kind === "state")) {
    const re = new RegExp(`^ *${(c.t_us / S).toFixed(3)} s +${c.state} +${c.control} +ratio ${c.ratio >= 0 ? "\\+" : "-"}` +
      `${Math.abs(c.ratio).toFixed(3)} `);
    assert.ok(lines.some((l) => re.test(l)), `no line for ${c.state} at ${c.t_us}`);
  }
  assert.match(text.stdout, /^ *19\.236 s +press note 0 ch 1 \(95 ms\)/m);
  assert.match(text.stdout, /^ *44\.670 s +expectedRatio 0\b/m);
  assert.match(text.stdout, /^control flips under 20 ms: 0$/m);

  const json = spawnSync(TOOL, [CAPTURE, "--json"], { encoding: "utf8" });
  assert.equal(json.status, 0, json.stderr);
  const objs = json.stdout.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(objs, tl.map((c) => JSON.parse(JSON.stringify(c))));
});

test("tools/platter-run --expected sets expectedRatio instead of the presses", () => {
  const r = spawnSync(TOOL, [CAPTURE, "--json", "--expected", "0:0"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const objs = r.stdout.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.ok(objs.some((o) => o.kind === "press"), "presses are still marked");
  assert.ok(!objs.some((o) => o.kind === "expected"), "0 from the start is no change");
  assert.ok(!objs.some((o) => o.state === "motor_at_speed"));
});

test("tools/platter-run exits 1 on an unreadable file or a broken line", () => {
  const broken = join(dir, "broken.jsonl");
  writeFileSync(broken, "{not json}\n");
  for (const f of [join(dir, "missing.jsonl"), broken]) {
    const r = spawnSync(TOOL, [f], { encoding: "utf8" });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /^platter-run: /);
    assert.equal(r.stdout, "");
  }
});

test("tools/platter-run on a capture with no platter messages marks the press and makes no update", () => {
  const f = join(dir, "notes.jsonl");
  writeFileSync(f, formatLine(toRecord({ status: 0x90, data: [0, 127] }, 1000)) +
    formatLine(toRecord({ status: 0x80, data: [0, 0] }, 96000)));
  const r = spawnSync(TOOL, [f, "--json"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const objs = r.stdout.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(objs.map((o) => o.kind), ["press", "expected"]);
});

// M4-08 review #2: heartbeats are timed on the decoder's absorbed clock (D21), so a wall clock stepping back doesn't
// hold the last ratio for as long as the step. Motor off, a hand turn at 0.5 (one tick per ms) that stops dead at
// 2 s; the clock steps back 1 s at 1.5 s. Before the fix the ratio stayed 0.500 until about 3.1 s.
test("runCore: a wall clock stepping back 1 s doesn't hold the ratio after a dead stop", () => {
  const records = (stepUs) => {
    const out = [];
    let cc = 0, pb = 0;
    for (let real = 0; real <= 4e6; real += 1000) {
      const t_us = real >= 1.5e6 ? real - stepUs : real;
      if (real < 2e6) {
        cc = (cc + 1) & 127;
        pb = (pb + 2822) & 16383;
        out.push({ t_us, bytes: "b006" + cc.toString(16).padStart(2, "0"), type: "cc" });
        out.push({ t_us, bytes: "e0" + (pb & 127).toString(16).padStart(2, "0") + (pb >> 7).toString(16).padStart(2, "0"), type: "pb" });
      } else if (real % 100000 === 0) {
        out.push({ t_us, bytes: "", type: "other" }); // keeps the heartbeats running in t_us
      }
    }
    return out;
  };
  const stepped = runCore(P, records(1e6), { expected: [{ t_us: 0, e: 0 }] });
  assert.equal(stepped.decoderStats.clockSteps, 1);
  const last = stepped.updates.findLastIndex((u) => !u.heartbeat);
  const late = stepped.updates.slice(last + 1 + 300000 / HEARTBEAT_US); // from 300 ms after the stop
  assert.ok(late.length > 0, "heartbeats after the stop");
  assert.ok(late.every((u) => Math.abs(u.ratio) <= 0.01), `ratio ${late[0].ratio} at ${late[0].t} µs`);
  assert.equal(stepped.stats.clampedTimes ?? 0, 0, "no heartbeat clamped to the last sample's time");
  assert.equal(stepped.stateStats.malformed, 0);
});

// M5-02: --deck 1|2 reads that deck's CC 6, pitch bend and note 0 (Play) on MIDI channel 1 or 2. Twins from
// tools/synth-platter (the step script, ch 1 and ch 2, the same seed) with a note 0 press at 0.3 s on their channel.
const STEP = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "motion", "step.json"), "utf8"));
const twin = (ch) => {
  const lines = readFileSync(synth.generate({ ...STEP, ch }), "utf8").trimEnd().split("\n");
  const press = [formatLine(toRecord({ status: 0x90 | (ch - 1), data: [0, 127] }, 300000)),
    formatLine(toRecord({ status: 0x80 | (ch - 1), data: [0, 0] }, 395000))];
  const all = [...lines.map((l) => l + "\n"), ...press];
  const f = join(dir, `step-ch${ch}.jsonl`);
  writeFileSync(f, all.sort((a, b) => JSON.parse(a).t_us - JSON.parse(b).t_us).join(""));
  return f;
};
const CH1 = twin(1), CH2 = twin(2);
const noCh = (cs) => cs.map((c) => (c.kind === "press" ? { ...c, ch: null } : c));
// Compared as JSON text: a deepEqual failure on thousands of updates makes node's diff run out of memory.
const same = (a, b, what) => assert.ok(JSON.stringify(a) === JSON.stringify(b), `${what} differ`);

test("runCore with deck 2 on the channel 2 twin makes the updates deck 1 makes on the channel 1 twin", () => {
  const one = runCore(P, readJsonl(CH1), { deck: 1 });
  const dflt = runCore(P, readJsonl(CH1));
  const two = runCore(P, readJsonl(CH2), { deck: 2 });
  assert.ok(one.updates.length > 500, `${one.updates.length} updates`);
  same(two.updates, one.updates, "deck 2's and deck 1's updates");
  same(dflt.updates, one.updates, "the default's and deck 1's updates");
  assert.deepEqual(two.presses.map((p) => [p.t_us, p.ms, p.ch]), [[300000, 95, 2]]);
  assert.deepEqual(one.presses.map((p) => [p.t_us, p.ms, p.ch]), [[300000, 95, 1]]);
  assert.ok(two.updates.some((u) => u.state === "motor_at_speed"), "the press started the motor");
  assert.deepEqual(two.decoderStats.samples, one.decoderStats.samples);
  assert.equal(two.decoderStats.timerErrors, 0);
  same(noCh(timeline(two)), noCh(timeline(one)), "the timelines");
});

test("runCore with the wrong deck reads nothing: no sample, no press", () => {
  const r = runCore(P, readJsonl(CH2), { deck: 1 });
  assert.equal(r.decoderStats.samples, 0);
  assert.deepEqual(r.updates, []);
  assert.deepEqual(r.presses, []);
});

test("tools/platter-run --deck 2 on the twin prints what --deck 1 (the default) prints on channel 1", () => {
  const out = (f, ...args) => {
    const r = spawnSync(TOOL, [f, ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const strip = (s) => s.replace(/^[^:]*step-ch[12]\.jsonl:/m, "").replace(/ ch [12]\b/g, " ch N");
  const one = out(CH1, "--deck", "1"), two = out(CH2, "--deck", "2");
  same(out(CH1), one, "the default's and --deck 1's text");
  same(strip(two), strip(one), "--deck 2's and --deck 1's text");
  assert.match(two, /^ *0\.300 s +press note 0 ch 2 \(95 ms\)$/m);
  assert.match(two, /expectedRatio: note 0 ch 2 presses toggle it/);
  assert.match(two, /^decoder: \d+ samples, 0 timer unwrap errors, \d+ untrusted, \d+ markers, 0 mis-timed markers, 0 orphan pitch bends$/m);
  assert.match(two, /^control flips under 20 ms: \d+$/m);
  const j1 = out(CH1, "--json").trimEnd().split("\n").map((l) => JSON.parse(l));
  const j2 = out(CH2, "--deck", "2", "--json").trimEnd().split("\n").map((l) => JSON.parse(l));
  same(noCh(j2), noCh(j1), "the --json lines");
  assert.deepEqual(j2.filter((c) => c.kind === "press").map((c) => c.ch), [2]);
});

test("tools/platter-run prints the decoder's timer unwrap errors: 0 on the quick capture", () => {
  const r = spawnSync(TOOL, [CAPTURE], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const d = run.decoderStats;
  assert.match(r.stdout, new RegExp(`^decoder: 29323 samples, 0 timer unwrap errors, ${d.untrustedTimers} untrusted, ` +
    `${d.markers} markers, 0 mis-timed markers, 0 orphan pitch bends$`, "m"));
});

test("tools/platter-run counts the decoder's mis-timed markers (M5-07): census 15 has 2 and flips no state at them", () => {
  const take = new URL("../captures/2026-10-23-census/15-motor-d1-33.jsonl", import.meta.url).pathname;
  const r = spawnSync(TOOL, [take], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^decoder: 63110 samples, 0 timer unwrap errors, 1 untrusted, 2 markers, 2 mis-timed markers, /m);
  // Before M5-07 each read -0.172 for one update: backspin -> scratching -> backspin at 5.207 and 37.989 s.
  assert.doesNotMatch(r.stdout, /^ +(5\.20[67]|37\.98[89]) s /m);
});

test("tools/platter-run --deck 3 (or 0, or none) exits 2 with the usage text, which names --deck", () => {
  for (const args of [["--deck", "3"], ["--deck", "0"], ["--deck"], ["--deck", "2", "--deck", "2"]]) {
    const r = spawnSync(TOOL, [CH1, ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, `${args}: ${r.stderr}`);
    assert.match(r.stderr, /^usage: tools\/platter-run .*\[--deck 1\|2\]/m);
    assert.equal(r.stdout, "");
  }
});

test("tools/platter-run --help documents --deck: channel and Play note per deck, deck 1 by default, takes 12 and 21", () => {
  const r = spawnSync(TOOL, ["--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--deck <1\|2>/);
  assert.match(r.stdout, /default 1/);
  assert.match(r.stdout, /deck 1: CC 6, pitch bend and Play \(note 0\) on MIDI channel 1/);
  assert.match(r.stdout, /deck 2: the same on channel 2/);
  assert.match(r.stdout, /12-hand-d2-slow\.jsonl/);
  assert.match(r.stdout, /21-motor-d2-33\.jsonl/);
});

test("tools/platter-run --json through a pipe is whole: census 24 with the fader, not the first 64 KiB (M5-08)", () => {
  const take = new URL("../captures/2026-10-23-census/24-pitch-d2.jsonl", import.meta.url).pathname;
  const r = spawnSync(TOOL, [take, "--deck", "2", "--expected", "fader:35", "--json"], { encoding: "utf8",
    maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.length > 1 << 16, `${r.stdout.length} bytes`);
  const changes = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(changes.filter((c) => c.kind === "press").length, 1);
  assert.ok(changes.filter((c) => c.kind === "expected").length > 1000);
});

// ------------------------------------------------------------------------- M5-08: the census platter takes
// Each take run with the arguments tools/platter-run-all lists for it (docs/research/2026-10-24-census-analysis.md
// § Platter runs): what Michael played must read back as states.
const censusRun = (n) => {
  const { file, args } = TAKES.find((t) => t.file.startsWith(n));
  const res = platterRun(P, readJsonl(join(ROOT, CENSUS_DIR, file)), parseRunArgs(args));
  return { file, args, ...res, states: res.changes.filter((c) => c.kind === "state") };
};

test("census 18 and 32 (backspin with the motor on) reach backspin, and come back to motor_at_speed", () => {
  for (const n of ["18", "32"]) {
    const r = censusRun(n);
    const at = r.states.findIndex((c) => c.state === "backspin");
    assert.ok(at > 0, `${r.file}: ${r.states.map((c) => c.state)}`);
    assert.equal(r.states[at - 1].state, "scratching", "the hand pulled the record back first");
    assert.equal(r.states.at(-1).state, "motor_at_speed", `${r.file} ends at speed`);
    assert.deepEqual(r.glitches, []);
  }
});

test("census 17 and 31 (record held, motor on) reach held with expectedRatio non-zero, and hand back after release", () => {
  for (const [n, e] of [["17", -1], ["31", 1]]) {
    const r = censusRun(n);
    const held = r.run.updates.filter((u) => u.state === "held");
    assert.ok(held.length > 100, `${r.file}: ${held.length} held updates`);
    for (const u of held) assert.equal(u.expectedRatio, e, `${r.file} at ${u.t} µs`);
    assert.deepEqual(r.states.map((c) => c.state),
      ["stopped", "motor_at_speed", "scratching", "held", "scratching", "settling", "motor_at_speed"], r.file);
    assert.deepEqual(r.glitches, []);
  }
});

test("census 19, 20, 33 and 34 (motor stopped by Play) end in stopped, with expectedRatio 0", () => {
  for (const n of ["19", "20", "33", "34"]) {
    const r = censusRun(n);
    const last = r.run.updates.at(-1);
    assert.equal(last.state, "stopped", r.file);
    assert.equal(last.expectedRatio, 0, r.file);
    assert.equal(r.states.at(-1).state, "stopped", r.file);
    assert.ok(r.states.some((c) => c.state === "motor_at_speed"), `${r.file} ran first`);
    assert.deepEqual(r.glitches, []);
  }
});

test("census 15 (deck 1 reversed, expectedRatio -1 from Play, D29) and 21 (deck 2) hold motor_at_speed to the end, 60 s", () => {
  for (const [n, e] of [["15", -1], ["21", 1]]) {
    const r = censusRun(n);
    const entry = r.run.updates.findIndex((u) => u.state === "motor_at_speed");
    const us = r.run.updates.slice(entry);
    assert.ok(us[0].t <= 3 * S, `${r.file}: at speed from ${us[0].t} µs`);
    assert.ok(us.at(-1).t - us[0].t >= 60 * S, `${r.file}: ${(us.at(-1).t - us[0].t) / S} s at speed`);
    for (const u of us) {
      assert.equal(u.state, "motor_at_speed", `${r.file} at ${u.t} µs`);
      assert.equal(u.control, "clock");
      assert.equal(u.expectedRatio, e);
    }
    assert.equal(r.states.at(-1).state, "motor_at_speed");
    assert.deepEqual(r.glitches, []);
  }
});

test("census 25 (Shift+Slip and torque with the motors stopped, deck 1 played once) ends in stopped", () => {
  const r = censusRun("25");
  assert.deepEqual(r.states.map((c) => c.state), ["stopped", "motor_at_speed", "scratching", "stopped"]);
  assert.deepEqual(r.run.presses.map((p) => Math.round(p.t_us / 1000)), [24855, 39780]);
  assert.equal(r.run.updates.at(-1).state, "stopped");
  assert.deepEqual(r.glitches, []);
});
