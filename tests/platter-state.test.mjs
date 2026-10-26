// The platter state machine and the hybrid switch-over decision (M4-06): which of six states the platter is in, who
// drives the track (`control`: the clock or the platter) and the track `position` that stays continuous across every
// change of control. Spec: docs/plans/2026-10-19-M4-platter-core.md, State machine (T1-T14, T5a) and Switch-over.
// Most tests drive the machine with scripted ratios at one update per ms; the jitter tests run synthetic platter
// data (tools/synth-platter) through the decoder and estimator first.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readJsonl } from "../tools/lib/jsonl.mjs";
import { loadPlatter, plain } from "./helpers/load-platter.mjs";
import { synthDir } from "./helpers/synth.mjs";
import { runEstimator } from "./helpers/run-core.mjs";
import { runCore } from "../tools/lib/platter-run.mjs";
import { faderExpected } from "../tools/lib/fader-sweeps.mjs";

const P = loadPlatter();
const D = P.DEFAULTS;
const NOMINAL = (D.TICKS_PER_REV * D.RPM_33) / 60; // 2000 ticks/s
const CLOCK_STATES = new Set(["stopped", "motor_at_speed"]);

// A scripted platter: run(ms, {r, e, play}) pushes one update per ms (stepUs) with ticks integrated from the
// ratio, r being a number or a function of the time in ms since the run's start. Every result is checked for
// the control rule of M4-06 step 2 and recorded in `out` as {t, ticks, r, e, state, control, position}.
function rig(config) {
  const sm = P.createStateMachine(config);
  const out = [];
  let t = -1000;
  let ticksF = 0;
  const run = (ms, { r, e, play, stepUs = 1000 }) => {
    const n = Math.round((ms * 1000) / stepUs);
    for (let i = 0; i < n; i++) {
      t += stepUs;
      const ratio = typeof r === "function" ? r((i * stepUs) / 1000) : r;
      if (out.length > 0) ticksF += (ratio * NOMINAL * stepUs) / 1e6;
      const ticks = Math.round(ticksF);
      const input = { ratio, hostTimeUs: t, expectedRatio: e, ticks };
      if (play !== undefined) input.playRatio = play;
      const res = sm.update(input);
      assert.equal(res.control, CLOCK_STATES.has(res.state) ? "clock" : "platter", `control in ${res.state}`);
      out.push({ t, ticks, r: ratio, e, ...plain(res) });
    }
    return out[out.length - 1];
  };
  const last = () => out[out.length - 1];
  // The first update (index into out) at or after `from` whose state is `state`.
  const firstIn = (state, from = 0) => out.findIndex((o, i) => i >= from && o.state === state);
  return { sm, out, run, last, firstIn, now: () => t };
}

// Brings a rig to motor_at_speed: motor on at ratio 1 until T4 has fired.
function atSpeed(config) {
  const g = rig(config);
  g.run(D.SETTLE_MS + 5, { r: 1, e: 1 });
  assert.equal(g.last().state, "motor_at_speed");
  return g;
}

// motor_at_speed, then a hand stop: T7 to held.
function held(config) {
  const g = atSpeed(config);
  g.run(D.TAKEOVER_MS + 5, { r: 0, e: 1 });
  assert.equal(g.last().state, "held");
  return g;
}

// motor_at_speed, then the hand drags at half speed: T7 to scratching.
function scratching(config) {
  const g = atSpeed(config);
  g.run(D.TAKEOVER_MS + 5, { r: 0.5, e: 1 });
  assert.equal(g.last().state, "scratching");
  return g;
}

// scratching, then let go: T11 to settling.
function settling(config) {
  const g = scratching(config);
  g.run(1, { r: 1, e: 1 });
  assert.equal(g.last().state, "settling");
  return g;
}

// motor on, then a backward spin: T1 to backspin.
function backspin(config) {
  const g = atSpeed(config);
  g.run(5, { r: -2, e: 1 });
  assert.equal(g.last().state, "backspin");
  return g;
}

// ---------------------------------------------------------------------------------------------------- API

test("createStateMachine returns update and stats; the first update starts from stopped under the clock", () => {
  const sm = P.createStateMachine();
  assert.equal(typeof sm.update, "function");
  assert.equal(typeof sm.stats, "function");
  assert.deepEqual(plain(sm.update({ ratio: 0, hostTimeUs: 0, expectedRatio: 0, ticks: 0 })),
    { state: "stopped", control: "clock", position: 0 });
  assert.deepEqual(plain(sm.stats()), { updates: 1, transitions: {}, malformed: 0 });
});

test("two machines don't share state", () => {
  const a = atSpeed();
  const b = rig();
  b.run(5, { r: 0, e: 0 });
  assert.equal(a.last().state, "motor_at_speed");
  assert.equal(b.last().state, "stopped");
  assert.equal(Object.keys(b.sm.stats().transitions).length, 0);
});

test("stats().transitions counts each transition as '<from>><to>'", () => {
  const g = held();
  assert.deepEqual(plain(g.sm.stats().transitions), { "stopped>motor_at_speed": 1, "motor_at_speed>held": 1 });
  assert.equal(g.sm.stats().updates, g.out.length);
});

// ------------------------------------------------------------------------------- transitions (plan table)

test("T4 stopped -> motor_at_speed: e > 0 and |dev| <= HANDBACK_TOL for SETTLE_MS, not sooner", () => {
  const g = rig();
  g.run(D.SETTLE_MS + 10, { r: 1.005, e: 1 });
  const i = g.firstIn("motor_at_speed");
  assert.ok(i > 0);
  assert.equal(g.out[i].t - g.out[0].t, D.SETTLE_MS * 1000, "fires exactly SETTLE_MS after the band was entered");
  assert.ok(g.out.slice(0, i).every((o) => o.state === "stopped"));
});

test("T4 waits through a spin-up: the SETTLE_MS timer starts when the ratio enters the band", () => {
  const g = rig();
  g.run(400, { r: (ms) => Math.min(1, ms / 400), e: 1 }); // a 400 ms ramp, as the capture's 19.236 s press
  g.run(300, { r: 1, e: 1 });
  const enter = g.out.findIndex((o) => Math.abs(o.r - 1) <= D.HANDBACK_TOL);
  const i = g.firstIn("motor_at_speed");
  assert.equal(g.out[i].t - g.out[enter].t, D.SETTLE_MS * 1000);
  assert.ok(g.out.slice(0, i).every((o) => o.state === "stopped"), "stopped (clock) through the spin-up");
});

test("T7 motor_at_speed -> held: ratio below tolerance for TAKEOVER_MS (the hold time), a shorter dip changes nothing", () => {
  const g = atSpeed();
  g.run(D.TAKEOVER_MS - 2, { r: 0, e: 1 });
  g.run(20, { r: 1, e: 1 });
  assert.ok(g.out.every((o, i) => i < g.firstIn("motor_at_speed") || o.state === "motor_at_speed"),
    `a ${D.TAKEOVER_MS - 2} ms dip is not a takeover`);
  const from = g.out.length;
  g.run(D.TAKEOVER_MS + 5, { r: 0, e: 1 });
  const i = g.firstIn("held", from);
  assert.equal(g.out[i].t - g.out[from].t, D.TAKEOVER_MS * 1000, "fires TAKEOVER_MS after the deviation began");
  assert.equal(g.out[i - 1].state, "motor_at_speed");
});

test("T7 motor_at_speed -> scratching when the ratio is off by more than TAKEOVER_TOL but above HELD_RATIO", () => {
  const g = atSpeed();
  g.run(D.TAKEOVER_MS + 1, { r: 1.2, e: 1 });
  assert.equal(g.last().state, "scratching");
  const h = atSpeed();
  h.run(D.TAKEOVER_MS + 1, { r: 0.5, e: 1 });
  assert.equal(h.last().state, "scratching");
});

test("T9 held -> scratching: |r| > HELD_EXIT_RATIO, and the hold hysteresis keeps 0.15 held", () => {
  const g = held();
  g.run(50, { r: 0.15, e: 1 });
  assert.equal(g.last().state, "held", "0.15 is between HELD_RATIO and HELD_EXIT_RATIO");
  g.run(1, { r: -0.25, e: 1 });
  assert.equal(g.last().state, "scratching");
});

test("held stays held under ±1 tick position dither through the decoder's markers and the estimator", () => {
  // A held record keeps sending (capture 38-41 s): about 16 samples/s, the position dithering by a tick, every
  // timer delta a saturation marker. Hand-built decoder samples, through the estimator with 20 ms heartbeats.
  const est = P.createSpeedEstimator();
  const g = held();
  const sm = g.sm;
  let t = g.now();
  const baseTicks = g.last().ticks;
  let timer = 0;
  const states = new Set();
  let maxAbs = 0;
  for (let k = 0; k < 40; k++) {
    const sampleTicks = baseTicks + (k % 2);
    for (let beat = 0; beat < 3; beat++) {
      t += 20000;
      const r = est.push({ ticks: sampleTicks, timer: beat === 0 ? timer-- : null, hostTimeUs: t });
      maxAbs = Math.max(maxAbs, Math.abs(r.ratio));
      states.add(sm.update({ ratio: r.ratio, hostTimeUs: t, expectedRatio: 1, ticks: sampleTicks }).state);
    }
  }
  assert.ok(maxAbs < D.HELD_RATIO, `|ratio| reached ${maxAbs}`);
  assert.deepEqual([...states], ["held"]);
});

test("T11 scratching -> settling: the ratio back within HANDBACK_TOL, immediately", () => {
  const g = scratching();
  g.run(1, { r: 1.009, e: 1 });
  assert.equal(g.last().state, "settling");
  const h = scratching();
  h.run(5, { r: 1.02, e: 1 });
  assert.equal(h.last().state, "scratching", "2 % is outside HANDBACK_TOL");
});

test("T11 held -> settling: a ratio within HANDBACK_TOL leaves held for settling", () => {
  const g = held({ HELD_EXIT_RATIO: 2 }); // keeps T9 out of the way, so the update goes straight to T11
  g.run(1, { r: 1, e: 1 });
  assert.equal(g.last().state, "settling");
});

test("T13 settling -> motor_at_speed after SETTLE_MS within HANDBACK_TOL; the timer starts on entering settling", () => {
  const g = settling();
  const enter = g.out.length - 1;
  g.run(D.SETTLE_MS + 5, { r: 1, e: 1 });
  const i = g.firstIn("motor_at_speed", enter);
  assert.equal(g.out[i].t - g.out[enter].t, D.SETTLE_MS * 1000);
  assert.ok(g.out.slice(enter, i).every((o) => o.state === "settling"));
});

test("T13: an excursion beyond HANDBACK_TOL restarts the settle timer without leaving settling", () => {
  const g = settling();
  g.run(100, { r: 1, e: 1 });
  g.run(1, { r: 1.02, e: 1 }); // 2 %: outside the handback band, inside the takeover band
  assert.equal(g.last().state, "settling");
  const restart = g.out.length;
  g.run(D.SETTLE_MS + 5, { r: 1, e: 1 });
  const i = g.firstIn("motor_at_speed", restart);
  assert.equal(g.out[i].t - g.out[restart].t, D.SETTLE_MS * 1000);
});

test("T13 counts from entering settling even when the ratio was in the band one update earlier (held -> T9 -> T11)", () => {
  const g = held();
  const from = g.out.length;
  g.run(D.SETTLE_MS + 5, { r: 1, e: 1 }); // released at once: T9 to scratching, then T11 to settling
  assert.equal(g.out[from].state, "scratching");
  assert.equal(g.out[from + 1].state, "settling");
  const i = g.firstIn("motor_at_speed", from);
  assert.equal(g.out[i].t - g.out[from + 1].t, D.SETTLE_MS * 1000, "SETTLE_MS from entering settling");
});

test("T14 settling -> held / scratching: |dev| > TAKEOVER_TOL, immediately", () => {
  const g = settling();
  g.run(1, { r: 0.6, e: 1 });
  assert.equal(g.last().state, "scratching");
  const h = settling();
  h.run(1, { r: 0.05, e: 1 });
  assert.equal(h.last().state, "held");
});

test("T1 any -> backspin: e > 0 and r < BACKSPIN_RATIO, immediately, from all four motor states", () => {
  for (const [name, make] of [["motor_at_speed", atSpeed], ["held", held], ["scratching", scratching],
    ["settling", settling]]) {
    const g = make();
    g.run(1, { r: D.BACKSPIN_RATIO, e: 1 });
    assert.notEqual(g.last().state, "backspin", `${name}: exactly BACKSPIN_RATIO is not below it`);
    const h = make();
    h.run(1, { r: -0.6, e: 1 });
    assert.equal(h.last().state, "backspin", `${name} -> backspin`);
    assert.equal(h.sm.stats().transitions[`${name}>backspin`], 1);
  }
});

test("T1 needs the motor on: with e = 0 a fast backward hand turn stays scratching (capture 9.4-9.8 s)", () => {
  const g = rig();
  g.run(20, { r: -0.3, e: 0 });
  assert.equal(g.last().state, "scratching");
  g.run(400, { r: -0.6, e: 0 });
  assert.ok(g.out.every((o) => o.state !== "backspin"));
});

test("T2 backspin -> stopped: e = 0 and |r| <= STOPPED_RATIO for STOP_MS", () => {
  const g = backspin();
  g.run(100, { r: -1, e: 0 });
  assert.equal(g.last().state, "backspin", "with the motor off the backspin decays in backspin, not scratching");
  const from = g.out.length;
  g.run(D.STOP_MS + 5, { r: 0.02, e: 0 });
  const i = g.firstIn("stopped", from);
  assert.equal(g.out[i].t - g.out[from].t, D.STOP_MS * 1000);
});

test("T3 backspin -> scratching: e > 0 and r >= BACKSPIN_EXIT_RATIO (the motor pulls the record forward)", () => {
  const g = backspin();
  g.run(5, { r: -0.45, e: 1 });
  assert.equal(g.last().state, "backspin", "-0.45 is inside the backspin hysteresis");
  g.run(1, { r: -0.4, e: 1 });
  assert.equal(g.last().state, "scratching");
});

test("backspin with the motor on: a synthetic backspin from motor_at_speed reaches backspin and comes back", () => {
  // The synth backspin script: 1 s at 1.0, then -3 decaying to 0 over 0.4 s. With the motor on, the motor
  // would pull it back to 1.0 (T3, T11, T13); the synth's ratio decays to 0, so the run ends held.
  const { out } = runEstimator(P, files.backspin);
  const g = rig();
  for (const o of out) g.sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks });
  const tr = g.sm.stats().transitions;
  assert.equal(tr["motor_at_speed>backspin"], 1, JSON.stringify(tr));
  assert.equal(tr["backspin>scratching"], 1, JSON.stringify(tr));
});

test("T5 stopped -> scratching: e = 0 and |r| > MOVE_RATIO for TAKEOVER_MS", () => {
  const g = rig();
  g.run(50, { r: 0.04, e: 0 });
  assert.equal(g.last().state, "stopped", "0.04 is under MOVE_RATIO");
  const from = g.out.length;
  g.run(D.TAKEOVER_MS + 5, { r: -0.3, e: 0 });
  const i = g.firstIn("scratching", from);
  assert.equal(g.out[i].t - g.out[from].t, D.TAKEOVER_MS * 1000);
});

test("T5a stopped -> held: e rises with the record held, |r| <= HELD_RATIO for HELD_START_MS", () => {
  const g = rig();
  g.run(100, { r: 0, e: 0 });
  const rise = g.out.length;
  g.run(D.HELD_START_MS + 5, { r: 0.01, e: 1 });
  const i = g.firstIn("held");
  assert.equal(g.out[i].t - g.out[rise].t, D.HELD_START_MS * 1000, "the record was still from the rise on");
});

test("T5a counts from the stillness when the record moves first after Play", () => {
  const g = rig();
  g.run(100, { r: 0, e: 0 });
  g.run(50, { r: 0.3, e: 1 }); // turning a little after the press
  const still = g.out.length;
  g.run(D.HELD_START_MS + 5, { r: 0.01, e: 1 }); // then held
  const i = g.firstIn("held");
  assert.equal(g.out[i].t - g.out[still].t, D.HELD_START_MS * 1000);
});

test("T6 stopped -> scratching / held: still off speed SPINUP_MS after e rose", () => {
  const g = rig();
  g.run(D.SPINUP_MS + 5, { r: 0.5, e: 1 }); // a record dragged at half speed through the spin-up
  const i = g.firstIn("scratching");
  assert.equal(g.out[i].t - g.out[0].t, D.SPINUP_MS * 1000 + 1000, "the first update more than SPINUP_MS after the rise");
  const h = rig();
  h.run(900, { r: 0.5, e: 1 });
  h.run(200, { r: 0.05, e: 1 }); // grabbed at 900 ms: T6 at 1001 ms comes before T5a's 150 ms
  const j = h.firstIn("held");
  assert.equal(h.out[j].t - h.out[0].t, D.SPINUP_MS * 1000 + 1000);
  assert.equal(h.sm.stats().transitions["stopped>held"], 1);
});

test("T8 motor_at_speed -> scratching and settling -> scratching: e becomes 0 (the spin-down runs on the platter)", () => {
  const g = atSpeed();
  g.run(1, { r: 1, e: 0 });
  assert.equal(g.last().state, "scratching");
  assert.equal(g.last().control, "platter");
  const h = settling();
  h.run(1, { r: 1, e: 0 });
  assert.equal(h.last().state, "scratching");
});

test("T10 scratching -> held: e > 0 and |r| <= HELD_RATIO for TAKEOVER_MS", () => {
  const g = scratching();
  const from = g.out.length;
  g.run(D.TAKEOVER_MS + 5, { r: 0.05, e: 1 });
  const i = g.firstIn("held", from);
  assert.equal(g.out[i].t - g.out[from].t, D.TAKEOVER_MS * 1000);
});

test("T12 scratching -> stopped and held -> stopped: e = 0 and |r| <= STOPPED_RATIO for STOP_MS", () => {
  for (const make of [scratching, held]) {
    const g = make();
    const from = g.out.length;
    g.run(D.STOP_MS + 5, { r: 0.01, e: 0 });
    const i = g.firstIn("stopped", from);
    assert.equal(g.out[i].t - g.out[from].t, D.STOP_MS * 1000);
  }
});

test("a whole session visits every state with the control rule holding on every update", () => {
  const g = rig();
  g.run(200, { r: 0, e: 0 });
  g.run(500, { r: (ms) => Math.min(1, ms / 300), e: 1 }); // spin-up
  g.run(50, { r: 0, e: 1 }); // hand stop
  g.run(200, { r: 0.6, e: 1 }); // drag
  g.run(20, { r: -1.5, e: 1 }); // backspin
  g.run(300, { r: 1, e: 1 }); // released
  g.run(600, { r: (ms) => Math.max(0, 1 - ms / 200), e: 0 }); // motor off, spin-down
  const seen = new Set(g.out.map((o) => o.state));
  assert.deepEqual([...seen].sort(), ["backspin", "held", "motor_at_speed", "scratching", "settling", "stopped"]);
  assert.equal(g.last().state, "stopped");
});

// --------------------------------------------------------------------------------- jitter and hysteresis

let synth;
const files = {};
before(() => {
  synth = synthDir("platter-state-");
  for (const name of ["constant33", "backspin", "scratch"]) files[name] = readJsonl(synth.generate(name));
  files.stall80 = readJsonl(synth.generate({ rpm: 33.333, seed: 8, segments: [
    { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "stall-burst", stallMs: 80, ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
  ] }));
});
after(() => synth.cleanup());

test("motor_at_speed stays put under ±1 tick jitter (synth constant33 through decoder and estimator)", () => {
  const { out } = runEstimator(P, files.constant33);
  const sm = P.createStateMachine();
  let reached = null;
  for (const o of out) {
    const r = sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks });
    if (reached === null && r.state === "motor_at_speed") reached = o.t;
  }
  assert.ok(reached !== null && reached - out[0].t <= 300000, `motor_at_speed after ${reached} µs`);
  assert.deepEqual(plain(sm.stats().transitions), { "stopped>motor_at_speed": 1 }, "no flip in 10 s");
});

test("hysteresis: a ratio oscillating at ±2 % never flips control, in clock or in platter mode", () => {
  const wobble = (ms) => 1 + 0.02 * Math.sin((2 * Math.PI * ms) / 100);
  const g = atSpeed();
  g.run(3000, { r: wobble, e: 1 });
  assert.ok(g.out.slice(g.firstIn("motor_at_speed")).every((o) => o.control === "clock"), "clock throughout");
  const h = scratching();
  const from = h.out.length;
  h.run(3000, { r: wobble, e: 1 });
  assert.ok(h.out.slice(from).every((o) => o.control === "platter"), "platter throughout");
});

test("hysteresis: control leaves the clock beyond ±3 % and comes back only within ±1 %", () => {
  const g = atSpeed();
  const at = (r, ms) => {
    g.run(ms, { r, e: 1 });
    return g.last().control;
  };
  assert.equal(at(1.025, 200), "clock", "2.5 % stays on the clock");
  assert.equal(at(0.975, 200), "clock", "-2.5 % stays on the clock");
  assert.equal(at(1.035, D.TAKEOVER_MS + 1), "platter", "3.5 % takes over");
  assert.equal(at(1.02, 500), "platter", "2 % is not close enough to hand back");
  assert.equal(at(1.005, D.SETTLE_MS - 1), "platter", "0.5 % settles first");
  assert.equal(at(1.005, 2), "clock", "and hands back after SETTLE_MS");
  const g2 = atSpeed();
  g2.run(D.TAKEOVER_MS + 1, { r: 0.965, e: 1 });
  assert.equal(g2.last().control, "platter", "-3.5 % takes over");
});

// ------------------------------------------------------------------------------------------ switch-over

const tickTol = 1;

test("under the clock, position advances at playRatio · NOMINAL_TICKS_PER_S, and playRatio defaults to e", () => {
  const g = atSpeed();
  const p0 = g.last().position;
  g.run(100, { r: 1, e: 1 });
  assert.ok(Math.abs(g.last().position - p0 - 0.1 * NOMINAL) < 1e-6, `${g.last().position - p0}`);
  const p1 = g.last().position;
  g.run(100, { r: 1, e: 1, play: 0.9 });
  // The first of those updates still covers an interval played at the previous playRatio (1.0).
  const want = 0.001 * NOMINAL * 1 + 0.099 * NOMINAL * 0.9;
  assert.ok(Math.abs(g.last().position - p1 - want) < 1e-6, `${g.last().position - p1} vs ${want}`);
});

test("takeover: the first platter position equals the clock position, then it follows the platter's ticks", () => {
  const g = atSpeed();
  g.run(50, { r: 1, e: 1 });
  const from = g.out.length;
  g.run(30, { r: 0, e: 1 });
  const i = g.out.findIndex((o, k) => k >= from && o.control === "platter");
  const clockBefore = g.out[i - 1].position;
  assert.ok(Math.abs(g.out[i].position - (clockBefore + NOMINAL * 0.001)) < 1e-6, "no jump at takeover");
  for (let k = i; k < g.out.length; k++) {
    assert.equal(g.out[k].position - g.out[i].position, g.out[k].ticks - g.out[i].ticks, "platter = ticks");
  }
});

test("handback invariant: on settling -> motor_at_speed, position is the integrated platter position (±1 tick)", () => {
  const g = atSpeed();
  g.run(300, { r: 1, e: 1 });
  const from = g.out.length;
  g.run(30, { r: 0, e: 1 }); // hand stop
  g.run(500, { r: 0, e: 1 }); // hold
  g.run(200, { r: (ms) => Math.min(1, 0.1 + ms / 50), e: 1 }); // release
  g.run(300, { r: 1, e: 1 });
  const take = g.out.findIndex((o, k) => k >= from && o.control === "platter");
  const back = g.out.findIndex((o, k) => k > take && o.control === "clock");
  assert.equal(g.out[back - 1].state, "settling");
  assert.equal(g.out[back].state, "motor_at_speed");
  const integrated = g.out[take].position + (g.out[back].ticks - g.out[take].ticks);
  assert.ok(Math.abs(g.out[back].position - integrated) <= tickTol,
    `handback at ${g.out[back].position}, integrated platter position ${integrated}`);
  // The clock resumes from that value, not from where it would be had nobody touched the record.
  const untouched = g.out[take].position + ((g.out[back].t - g.out[take].t) / 1e6) * NOMINAL;
  assert.ok(untouched - g.out[back].position > 900, "the hold cost ~1000 ticks that are not caught up");
  assert.ok(Math.abs(g.out[back + 1].position - (g.out[back].position + NOMINAL * 0.001)) < 1e-6);
});

test("handback invariant on synthetic data: every control change through a scratch keeps position continuous", () => {
  // The synth scratch script: 1 s at 1.0, 2 s of ±200-tick back-and-forth, 1 s at 1.0, through decoder and
  // estimator.
  const { out } = runEstimator(P, files.scratch);
  const sm = P.createStateMachine();
  let prev = null;
  let take = null;
  let handbacks = 0;
  for (const o of out) {
    const r = plain(sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks }));
    if (prev !== null && prev.res.control === "clock" && r.control === "platter") {
      const clock = prev.res.position + (NOMINAL * (o.t - prev.t)) / 1e6;
      assert.ok(Math.abs(r.position - clock) < 1e-6, `takeover jump at ${o.t}`);
      take = { position: r.position, ticks: o.ticks };
    }
    if (prev !== null && prev.res.control === "platter" && r.control === "clock") {
      const integrated = take.position + (o.ticks - take.ticks);
      assert.ok(Math.abs(r.position - integrated) <= tickTol, `handback at ${o.t}: ${r.position} vs ${integrated}`);
      handbacks++;
    }
    prev = { t: o.t, res: r };
  }
  assert.ok(handbacks >= 1, "the scratch hands back to the clock");
  assert.equal(prev.res.state, "motor_at_speed");
});

test("D24: a host stall over STALL_MS at speed takes over, but the burst's ticks don't skip the track", () => {
  // 80 ms with no MIDI at ratio 1.0, then the burst. The estimator reads ~0 after STALL_MS, so T7 takes over
  // as held (plan, Speed estimator: a stall-made held). The clock already played the stall at 1.0, so the
  // burst's ticks, which report that same motion, must not move the track a second time. The burst's first
  // sample is the decoder's `untrusted` one (a host gap with the device still timing ticks), which confirms it.
  const { out } = runEstimator(P, files.stall80);
  const sm = P.createStateMachine();
  let prev = null;
  let first = null;
  let worstStep = 0;
  for (const o of out) {
    const r = plain(sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks,
      untrusted: o.untrusted }));
    if (first === null && r.state === "motor_at_speed") first = { t: o.t, position: r.position };
    if (prev !== null) {
      const step = r.position - prev.position - (NOMINAL * (o.t - prev.t)) / 1e6;
      worstStep = Math.max(worstStep, Math.abs(step));
    }
    prev = { t: o.t, position: r.position, state: r.state };
  }
  const tr = sm.stats().transitions;
  assert.equal(tr["motor_at_speed>held"], 1, `the stall takes over: ${JSON.stringify(tr)}`);
  assert.equal(prev.state, "motor_at_speed");
  const untouched = first.position + ((prev.t - first.t) / 1e6) * NOMINAL;
  assert.ok(Math.abs(prev.position - untouched) <= 3, `ends at ${prev.position}, untouched clock ${untouched}`);
  assert.ok(worstStep <= 8, `largest jump against the clock between two updates: ${worstStep} ticks`);
});

test("D24 for every stall length: 40-150 ms stalls at speed leave the track within 3 ticks of the clock", () => {
  // From 60 ms the stall takes over; at 60-75 ms T7 fires on the burst's first (untrusted) sample itself,
  // which already carries some of the stall's ticks.
  for (const stallMs of [40, 55, 60, 65, 70, 75, 80, 100, 150]) {
    const { out } = runEstimator(P, readJsonl(synth.generate({ rpm: 33.333, seed: 9, segments: [
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "stall-burst", stallMs, ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    ] })));
    const sm = P.createStateMachine();
    let first = null;
    let last = null;
    for (const o of out) {
      const r = sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks, untrusted: o.untrusted });
      if (first === null && r.state === "motor_at_speed") first = { t: o.t, position: r.position };
      last = { t: o.t, position: r.position, state: r.state };
    }
    const off = last.position - first.position - ((last.t - first.t) / 1e6) * NOMINAL;
    assert.equal(last.state, "motor_at_speed");
    assert.ok(Math.abs(off) <= 3, `${stallMs} ms stall: the track ends ${off} ticks off the clock`);
  }
});

test("D24 with a spread-out backlog: a stall's burst arriving over 8-12 ms still doesn't skip the track", () => {
  // M4-08 review #3: Mixxx may hand a stall's backlog to the script over several ms (one message after another,
  // Date.now() in whole ms). With the burst window at PAIR_WINDOW_US (2 ms) a burst spread at 50 µs per message
  // skipped 100 ticks (50 ms). Each burst message here arrives 50 µs after the one before, on a 1 ms clock.
  const spread = (recs, perMsgUs) => {
    const count = new Map();
    for (const r of recs) count.set(r.t_us, (count.get(r.t_us) ?? 0) + 1);
    const [burstUs] = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    let k = 0;
    let shift = 0;
    return recs.map((r) => {
      if (r.t_us === burstUs) {
        shift = Math.floor((k++ * perMsgUs) / 1000) * 1000;
        return { ...r, t_us: r.t_us + shift };
      }
      return r.t_us > burstUs && r.t_us < burstUs + shift + 1000 ? { ...r, t_us: burstUs + shift } : r;
    });
  };
  for (const stallMs of [80, 120]) {
    const recs = spread(readJsonl(synth.generate({ rpm: 33.333, seed: 3, segments: [
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "stall-burst", stallMs, ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    ] })), 50);
    const { out } = runEstimator(P, recs);
    const sm = P.createStateMachine();
    let first = null;
    let last = null;
    for (const o of out) {
      const r = sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks, untrusted: o.untrusted });
      if (first === null && r.state === "motor_at_speed") first = { t: o.t, position: r.position };
      last = { t: o.t, position: r.position, state: r.state };
    }
    assert.ok(sm.stats().transitions["motor_at_speed>held"] >= 1, `${stallMs} ms: the stall takes over`);
    const off = last.position - first.position - ((last.t - first.t) / 1e6) * NOMINAL;
    assert.equal(last.state, "motor_at_speed");
    assert.ok(Math.abs(off) <= 3, `${stallMs} ms stall, burst over ${(stallMs * 2 * 50) / 1000} ms: ${off} ticks off`);
  }
});

test("D24: a stall-made takeover absorbs only forward ticks up to the clock's advance; backward motion counts", () => {
  const g = atSpeed();
  g.run(100, { r: 1, e: 1 });
  const sm = g.sm;
  let t = g.now();
  const ticks = g.last().ticks;
  const before = g.last().position;
  // 60 ms of silence: heartbeats with the same ticks and the estimator's capped ratio.
  for (let k = 1; k <= 3; k++) sm.update({ ratio: k < 3 ? 1 : 0.008, hostTimeUs: (t += 20000), expectedRatio: 1, ticks });
  for (let k = 0; k < 9; k++) sm.update({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks });
  const take = plain(sm.update({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks })); // T7
  assert.equal(take.state, "held");
  const advance = take.position - before; // what the clock played since the last tick: 70 ms, 140 ticks
  assert.ok(Math.abs(advance - 140) < 1e-6, `advance ${advance}`);
  // The burst: 100 forward ticks (absorbed), 50 back (counted), forward again to +150 (the 50 retraced count,
  // 100 -> 140 is absorbed, the last 10 count), then on.
  const at = (n, r, untrusted) =>
    plain(sm.update({ ratio: r, hostTimeUs: (t += 100), expectedRatio: 1, ticks: ticks + n, untrusted })).position;
  const T = take.position;
  for (const [n, want] of [[100, 0], [50, -50], [150, 10], [200, 60], [190, 50]]) {
    const got = at(n, 0.15, n === 100) - T;
    assert.ok(Math.abs(got - want) < 1e-9, `ticks +${n}: position T${got >= 0 ? "+" : ""}${got}, want ${want}`);
  }
});

// A stall-made takeover at speed, as in the test above: atSpeed, 100 ms at 1.0, then 70 ms of silence.
function silentTakeover() {
  const g = atSpeed();
  g.run(100, { r: 1, e: 1 });
  let t = g.now();
  const ticks = g.last().ticks;
  for (let k = 1; k <= 3; k++) g.sm.update({ ratio: k < 3 ? 1 : 0.008, hostTimeUs: (t += 20000), expectedRatio: 1, ticks });
  let take;
  for (let k = 0; k < 10; k++) take = plain(g.sm.update({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks }));
  assert.equal(take.state, "held");
  const next = (n, untrusted) =>
    plain(g.sm.update({ ratio: 0.15, hostTimeUs: (t += 1000), expectedRatio: 1, ticks: ticks + n, untrusted })).position;
  return { take, next };
}

test("D24 needs the burst's confirmation: if the first tick after the silence isn't untrusted, nothing is absorbed", () => {
  for (const flag of [undefined, false, "yes", 1]) {
    const { take, next } = silentTakeover();
    assert.ok(Math.abs(next(2, flag) - (take.position + 2)) < 1e-9, `untrusted ${flag}: the first ticks count`);
    // Decided at the first tick change: a later untrusted sample doesn't arm it again.
    assert.ok(Math.abs(next(100, true) - (take.position + 100)) < 1e-9, `untrusted ${flag}: later ticks count`);
  }
  const { take, next } = silentTakeover();
  assert.ok(Math.abs(next(0, true) - take.position) < 1e-9, "no tick change: undecided");
  assert.ok(Math.abs(next(100, true) - take.position) < 1e-9, "the first tick change is untrusted: absorbed");
});

test("D24 absorbs only what the burst delivers: a hand that slowed the record in the stall moves the track after", () => {
  // The review's case: the stall hid a slowdown, so the burst carries 32 ticks, not the clock's 140. Ticks that
  // arrive more than BURST_MS after the confirming sample are new motion and count.
  const g = atSpeed();
  g.run(100, { r: 1, e: 1 });
  let t = g.now();
  const ticks = g.last().ticks;
  for (let k = 1; k <= 3; k++) g.sm.update({ ratio: k < 3 ? 1 : 0.008, hostTimeUs: (t += 20000), expectedRatio: 1, ticks });
  let take;
  for (let k = 0; k < 10; k++) take = plain(g.sm.update({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks }));
  assert.equal(take.state, "held");
  const at = (dUs, n, untrusted) =>
    plain(g.sm.update({ ratio: 0.2, hostTimeUs: (t += dUs), expectedRatio: 1, ticks: ticks + n, untrusted })).position;
  const T = take.position;
  assert.ok(Math.abs(at(1000, 30, true) - T) < 1e-9, "the burst's first sample: absorbed");
  assert.ok(Math.abs(at(0, 32) - T) < 1e-9, "the rest of the burst, same host time: absorbed");
  assert.ok(Math.abs(at(D.BURST_MS * 1000 + 1000, 72) - (T + 40)) < 1e-9, "after the burst: counted");
  assert.ok(Math.abs(at(1000, 172) - (T + 140)) < 1e-9, "and on");
});

test("D24 doesn't fire on a dead hand stop: the release starts with a marker, and the track follows at once", () => {
  // The review's case: 1 s at 1.0, a dead stop with no dither for 0.5 s, a 100 ms spin-up, then 1.0. T7 fires
  // after STALL_MS + TAKEOVER_MS of silence, as for a host stall, but the first sample after the stop is a
  // saturation marker (the device saw no tick for over 5.8 ms), not untrusted, so nothing is absorbed.
  const segments = [{ kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "constant", ratio: 0, seconds: 0.5, jitterTicks: 1 }];
  for (let k = 1; k <= 10; k++) segments.push({ kind: "constant", ratio: k / 10, seconds: 0.01, jitterTicks: 1 });
  segments.push({ kind: "constant", ratio: 1, seconds: 0.5, jitterTicks: 1 });
  const { out } = runEstimator(P, readJsonl(synth.generate({ rpm: 33.333, seed: 2, segments })));
  const sm = P.createStateMachine();
  let prev = null;
  let lastTickUs = null;
  let take = null;
  let handbacks = 0;
  for (const o of out) {
    const r = plain(sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: 1, ticks: o.ticks,
      untrusted: o.untrusted }));
    if (prev !== null && prev.control === "clock" && r.control === "platter") {
      take = { position: r.position, ticks: o.ticks };
      assert.ok(o.t - lastTickUs >= D.STALL_MS * 1000, `a silent takeover (${o.t - lastTickUs} µs since a tick)`);
    }
    if (take !== null && r.control === "platter") {
      assert.ok(Math.abs(r.position - (take.position + o.ticks - take.ticks)) < 1e-9, `absorbed at ${o.t}`);
    }
    if (prev !== null && prev.control === "platter" && r.control === "clock") handbacks++;
    if (prev === null || o.ticks !== prev.ticks) lastTickUs = o.t;
    prev = { ...r, ticks: o.ticks };
  }
  assert.ok(take !== null && handbacks === 1, `one takeover and one handback (${JSON.stringify(sm.stats().transitions)})`);
});

test("D24 applies only to takeovers from motor_at_speed: a record held through Play (T5a) absorbs nothing", () => {
  const g = rig();
  g.run(100, { r: 0, e: 0 });
  g.run(D.HELD_START_MS + 1, { r: 0, e: 1 }); // the clock runs at e while stopped; the ticks don't move
  assert.equal(g.last().state, "held");
  const T = g.last().position;
  assert.ok(T >= 290, `the clock played ${T} ticks during the hold`);
  const r = g.sm.update({ ratio: 0.15, hostTimeUs: g.now() + 1000, expectedRatio: 1, ticks: g.last().ticks + 100,
    untrusted: true });
  assert.equal(r.position, T + 100);
});

test("D24 after a handback: a stall right after it absorbs only the clock's advance since the handback", () => {
  const g = settling();
  g.run(D.SETTLE_MS, { r: 1, e: 1 }); // ends on the handback update itself
  const back = g.last();
  assert.equal(back.state, "motor_at_speed");
  assert.equal(g.out[g.out.length - 2].state, "settling");
  const sm = g.sm;
  let t = g.now();
  for (let k = 1; k <= 3; k++) sm.update({ ratio: k < 3 ? 1 : 0.008, hostTimeUs: (t += 20000), expectedRatio: 1, ticks: back.ticks });
  let take;
  for (let k = 0; k < 10; k++) take = plain(sm.update({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks: back.ticks }));
  assert.equal(take.state, "held");
  const advance = take.position - back.position;
  const r = sm.update({ ratio: 0.15, hostTimeUs: (t += 1000), expectedRatio: 1, ticks: back.ticks + advance + 10,
    untrusted: true });
  assert.ok(Math.abs(r.position - (take.position + 10)) < 1e-9, `${r.position - take.position} past the takeover, want 10`);
});

test("handback through T12 (motor off, platter still) also resumes the clock from the platter position", () => {
  const g = atSpeed();
  g.run(1, { r: 1, e: 0 }); // T8
  g.run(200, { r: (ms) => Math.max(0, 1 - ms / 100), e: 0 }); // spin-down
  g.run(D.STOP_MS + 5, { r: 0, e: 0 });
  const back = g.out.findIndex((o, k) => k > 0 && o.control === "clock" && g.out[k - 1].control === "platter");
  const take = g.out.findIndex((o, k) => k > 0 && o.control === "platter" && g.out[k - 1].control === "clock");
  assert.equal(g.out[back].state, "stopped");
  assert.equal(g.out[back].position, g.out[take].position + (g.out[back].ticks - g.out[take].ticks));
  assert.equal(g.last().position, g.out[back].position, "paused (playRatio 0) the clock stands");
});

test("a rate_ratio change in clock mode changes expectedRatio without a transition", () => {
  const g = atSpeed();
  const before = plain(g.sm.stats().transitions);
  g.run(200, { r: 1.08, e: 1.08 }); // pitch fader +8 %, the motor follows on the same update
  g.run(5, { r: (ms) => 1.08 - (0.16 * (ms + 1)) / 5, e: 0.92 }); // fader to -8 %, the motor follows in 5 ms
  g.run(200, { r: 0.92, e: 0.92 });
  assert.deepEqual(plain(g.sm.stats().transitions), before, "no transition");
  assert.equal(g.last().state, "motor_at_speed");
  const p = g.last().position;
  g.run(100, { r: 0.92, e: 0.92 });
  assert.ok(Math.abs(g.last().position - p - 0.1 * NOMINAL * 0.92) < 1e-6, "the clock plays at the new rate");
});

test("a +8 % pitch-fader step the platter follows, through the decoder and the real estimator: no transition", () => {
  // Synthetic motor: 1 s at 1.0, then 1 s at 1.08, and expectedRatio follows the fader at the same instant.
  // (Whether the One's motor follows the fader at all is UNVERIFIED, spec §6 step 5.)
  const { out } = runEstimator(P, readJsonl(synth.generate({ rpm: 33.333, seed: 6, segments: [
    { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    { kind: "constant", ratio: 1.08, seconds: 1, jitterTicks: 1 },
  ] })));
  const sm = P.createStateMachine();
  const stepUs = out[0].t + 1e6;
  for (const o of out) {
    sm.update({ ratio: o.ratio, hostTimeUs: o.t, expectedRatio: o.t < stepUs ? 1 : 1.08, ticks: o.ticks });
  }
  assert.deepEqual(plain(sm.stats().transitions), { "stopped>motor_at_speed": 1 });
});

test("a rate_ratio change re-bases dev at once: a platter that doesn't follow is a takeover", () => {
  const g = atSpeed();
  g.run(D.TAKEOVER_MS + 1, { r: 1, e: 1.08 });
  assert.equal(g.last().state, "scratching");
});

test("RETARGET_MS widens the at-speed band to the old e for that long after a change", () => {
  const g = atSpeed({ RETARGET_MS: 100 });
  g.run(80, { r: 1, e: 1.08 }); // the motor lags the fader by 80 ms
  g.run(100, { r: 1.08, e: 1.08 });
  assert.equal(g.last().state, "motor_at_speed");
  assert.equal(Object.keys(g.sm.stats().transitions).length, 1);
  const h = atSpeed({ RETARGET_MS: 100 });
  h.run(120, { r: 1, e: 1.08 }); // still lagging after RETARGET_MS
  assert.equal(h.last().state, "scratching");
});

// ------------------------------------------------------------------------------------- malformed input

test("update never throws and returns the previous result on malformed input", () => {
  const g = scratching();
  const prev = g.last();
  const want = { state: prev.state, control: prev.control, position: prev.position };
  const t = g.now();
  const ok = { ratio: 0.5, hostTimeUs: t + 1000, expectedRatio: 1, ticks: prev.ticks + 1 };
  const bad = [
    undefined, null, 42, "x", [],
    { ...ok, ratio: NaN }, { ...ok, ratio: Infinity }, { ...ok, ratio: "0.5" }, { ...ok, ratio: undefined },
    { ...ok, ticks: NaN }, { ...ok, ticks: -Infinity }, { ...ok, ticks: "3" },
    { ...ok, expectedRatio: NaN }, { ...ok, expectedRatio: -Infinity }, { ...ok, expectedRatio: null },
    { ...ok, hostTimeUs: t - 1 }, { ...ok, hostTimeUs: NaN }, { ...ok, hostTimeUs: "1" },
    { ...ok, playRatio: NaN }, { ...ok, playRatio: "1" },
    { get ratio() { throw new Error("boom"); }, hostTimeUs: t + 1000, expectedRatio: 1, ticks: 0 },
    new Proxy({}, { get() { throw new Error("trap"); } }),
  ];
  bad.forEach((input, i) => {
    let res;
    assert.doesNotThrow(() => { res = g.sm.update(input); });
    assert.deepEqual(plain(res), want, `bad input #${i}`);
  });
  assert.equal(g.sm.stats().malformed, bad.length);
  assert.equal(g.sm.stats().updates, g.out.length, "malformed input isn't an update");
  // The machine carries on as if nothing happened.
  assert.equal(plain(g.sm.update({ ...ok, ratio: 1 })).state, "settling");
});

test("playRatio: null is malformed, a negative rate (reverse) runs the clock backwards", () => {
  const g = atSpeed();
  const t = g.now();
  const p = g.last().position;
  const base = { ratio: 1, expectedRatio: 1, ticks: g.last().ticks };
  g.sm.update({ ...base, hostTimeUs: t + 1000, playRatio: null });
  assert.equal(g.sm.stats().malformed, 1);
  g.sm.update({ ...base, hostTimeUs: t + 1000, playRatio: -1 }); // covers t .. t+1 ms at the old rate, 1.0
  const r = g.sm.update({ ...base, hostTimeUs: t + 101000, playRatio: -1 });
  assert.ok(Math.abs(r.position - (p + 2 - 200)) < 1e-6, `${r.position - p}`);
});

test("the returned result is a copy: mutating it changes nothing", () => {
  const g = atSpeed();
  const r = g.sm.update({ ratio: 1, hostTimeUs: g.now() + 1000, expectedRatio: 1, ticks: g.last().ticks + 2 });
  r.state = "held";
  r.position = -1;
  const again = g.sm.update({ ratio: NaN, hostTimeUs: 0, expectedRatio: 1, ticks: 0 });
  assert.equal(again.state, "motor_at_speed");
  assert.notEqual(again.position, -1);
});

test("config: valid overrides apply, invalid ones fall back to DEFAULTS, and config is not mutated", () => {
  const config = Object.freeze({ TAKEOVER_MS: 40, SETTLE_MS: "x", HANDBACK_TOL: -1 });
  const g = atSpeed(config);
  g.run(30, { r: 0, e: 1 });
  assert.equal(g.last().state, "motor_at_speed", "TAKEOVER_MS 40");
  g.run(15, { r: 0, e: 1 });
  assert.equal(g.last().state, "held");
  for (const bad of [null, 7, "x", []]) {
    const sm = P.createStateMachine(bad);
    assert.equal(sm.update({ ratio: 1, hostTimeUs: 0, expectedRatio: 1, ticks: 0 }).state, "stopped");
  }
  const g45 = rig({ rpm: D.RPM_45 });
  g45.run(D.SETTLE_MS + 5, { r: 1, e: 1 });
  const p = g45.last().position;
  g45.run(100, { r: 1, e: 1 });
  assert.ok(Math.abs(g45.last().position - p - 270) < 1e-6, "rpm 45: 2700 ticks/s");
});

// ---------------------------------------------------------------------------- D25: configurable switch-over

// D25 (Michael, 2026-10-24): the thresholds between Mixxx's clock and the platter are his to tune, so they are config
// overrides of DEFAULTS. One step script, run with the defaults and with D25_CONFIG; each step is placed so the two
// predict different timing. Returns the first-update index of every state change as [index, state].
const D25_CONFIG = Object.freeze({ TAKEOVER_TOL: 0.06, HANDBACK_TOL: 0.02, TAKEOVER_MS: 40, SETTLE_MS: 400 });
function d25Script(config) {
  const g = rig(config);
  g.run(500, { r: 1, e: 1 }); //       0-499: motor on at speed
  g.run(200, { r: 1.045, e: 1 }); // 500-699: 4.5 % fast (between the two TAKEOVER_TOLs)
  g.run(100, { r: 1, e: 1 }); //     700-799: back on speed
  g.run(200, { r: 1.08, e: 1 }); //  800-999: 8 % fast (past both)
  g.run(1000, { r: 1.015, e: 1 }); // 1000-1999: 1.5 % fast (between the two HANDBACK_TOLs)
  const changes = [];
  g.out.forEach((o, i) => {
    if (i === 0 || o.state !== g.out[i - 1].state) changes.push([i, o.state]);
  });
  return changes;
}

test("D25 configurable switch-over: TAKEOVER_TOL 0.06, HANDBACK_TOL 0.02, TAKEOVER_MS 40, SETTLE_MS 400 move takeover and handback as predicted", () => {
  // Defaults: at speed after SETTLE_MS 150 (update 150); 4.5 % is past TAKEOVER_TOL 0.03, so the platter takes over
  // TAKEOVER_MS 10 after it starts (510) and, back on speed, settles at once (700); the 8 % step comes before the
  // 150 ms handback (850), and from settling T14 leaves at once (800). 1.5 % is outside HANDBACK_TOL 0.01: the
  // platter keeps control to the end.
  assert.deepEqual(d25Script(), [
    [0, "stopped"], [150, "motor_at_speed"], [510, "scratching"], [700, "settling"], [800, "scratching"],
  ]);
  // D25_CONFIG: at speed after 400 ms (400); 4.5 % is inside 0.06, nothing happens; 8 % takes over 40 ms after it
  // starts (840); 1.5 % is inside HANDBACK_TOL 0.02, so it settles at once (1000) and hands back 400 ms later (1400).
  assert.deepEqual(d25Script(D25_CONFIG), [
    [0, "stopped"], [400, "motor_at_speed"], [840, "scratching"], [1000, "settling"], [1400, "motor_at_speed"],
  ]);
});

test("D25: an invalid override (negative, NaN, a string, null) falls back to its default without throwing", () => {
  const defaults = d25Script();
  for (const [i, bad] of [
    { TAKEOVER_TOL: -0.06, HANDBACK_TOL: -0.02, TAKEOVER_MS: -40, SETTLE_MS: -400 },
    { TAKEOVER_TOL: "0.06", HANDBACK_TOL: "0.02", TAKEOVER_MS: "40", SETTLE_MS: "400" },
    { TAKEOVER_TOL: NaN, HANDBACK_TOL: Infinity, TAKEOVER_MS: null, SETTLE_MS: undefined },
    { TAKEOVER_TOL: 0, HANDBACK_TOL: 0, TAKEOVER_MS: [], SETTLE_MS: {} },
    { get TAKEOVER_TOL() { throw new Error("getter"); } },
  ].entries()) {
    assert.deepEqual(d25Script(bad), defaults, `case ${i}`);
  }
  // One invalid key among valid ones: only that key falls back (SETTLE_MS 400 stays, TAKEOVER_MS -40 is 10).
  const mixed = d25Script({ ...D25_CONFIG, TAKEOVER_MS: -40 });
  assert.deepEqual(mixed, [
    [0, "stopped"], [400, "motor_at_speed"], [810, "scratching"], [1000, "settling"], [1400, "motor_at_speed"],
  ]);
});

test("D25: a pair that breaks its hysteresis falls back to both defaults", () => {
  const defaults = d25Script();
  // HANDBACK_TOL at or above TAKEOVER_TOL: both fall back (if only HANDBACK_TOL did, 0.06 would ignore the 4.5 % step).
  assert.deepEqual(d25Script({ TAKEOVER_TOL: 0.06, HANDBACK_TOL: 0.07 }), defaults);
  assert.deepEqual(d25Script({ TAKEOVER_TOL: 0.06, HANDBACK_TOL: 0.06 }), defaults);
  assert.deepEqual(d25Script({ HANDBACK_TOL: 0.05 }), defaults, "0.05 against the default 0.03");
  // HELD_EXIT_RATIO at or below HELD_RATIO: both fall back, so 0.15 stays held (HELD_EXIT_RATIO 0.2) and 0.25 leaves.
  for (const config of [{ HELD_RATIO: 0.3, HELD_EXIT_RATIO: 0.25 }, { HELD_EXIT_RATIO: 0.1 }]) {
    const g = held(config);
    g.run(50, { r: 0.15, e: 1 });
    assert.equal(g.last().state, "held", JSON.stringify(config));
    g.run(1, { r: 0.25, e: 1 });
    assert.equal(g.last().state, "scratching", JSON.stringify(config));
  }
  // BACKSPIN_RATIO at or above BACKSPIN_EXIT_RATIO: both fall back, so -0.45 is not a backspin.
  for (const config of [{ BACKSPIN_RATIO: -0.3 }, { BACKSPIN_RATIO: -0.6, BACKSPIN_EXIT_RATIO: -0.7 },
    { BACKSPIN_RATIO: 0.5, BACKSPIN_EXIT_RATIO: 0.6 }]) {
    const g = scratching(config);
    g.run(50, { r: -0.45, e: 1 });
    assert.equal(g.last().state, "scratching", JSON.stringify(config));
    g.run(1, { r: -0.55, e: 1 });
    assert.equal(g.last().state, "backspin", JSON.stringify(config));
  }
});

test("D25: TUNABLE names the user-tunable set, every key of it in DEFAULTS", () => {
  assert.deepEqual([...P.TUNABLE], ["TAKEOVER_TOL", "HANDBACK_TOL", "TAKEOVER_MS", "SETTLE_MS", "HELD_RATIO",
    "HELD_EXIT_RATIO", "STALL_MS", "STOP_MS", "SPINUP_MS", "HELD_START_MS", "BACKSPIN_RATIO"]);
  assert.ok(Object.isFrozen(P.TUNABLE));
  assert.deepEqual(plain(P.TUNABLE.filter((k) => !(k in P.DEFAULTS))), []);
});

// ------------------------------------------------------------------------------------------ reverse (D29)

const CENSUS = (name) => new URL(`../captures/2026-10-23-census/${name}`, import.meta.url).pathname;

// Feeds the same inputs to two machines, the second mirrored (ratio, expectedRatio, playRatio and ticks negated):
// the motor turning backwards, as with deck 1's reverse pad on in census 15 and 17. Returns both result lists.
function mirrorPair(config, inputs) {
  const fwd = P.createStateMachine(config);
  const rev = P.createStateMachine(config);
  const neg = (x) => (x === undefined ? undefined : x === 0 ? 0 : -x);
  const a = [], b = [];
  for (const u of inputs) {
    a.push(plain(fwd.update(u)));
    b.push(plain(rev.update({ ...u, ratio: neg(u.ratio), expectedRatio: neg(u.expectedRatio),
      playRatio: neg(u.playRatio), ticks: neg(u.ticks) })));
  }
  assert.equal(rev.stats().malformed, fwd.stats().malformed, "malformed counts");
  return { a, b, fwd, rev };
}

function assertMirrored(name, config, inputs) {
  const { a, b, fwd } = mirrorPair(config, inputs);
  assert.equal(fwd.stats().malformed, 0, `${name}: the forward run is all well-formed`);
  for (let i = 0; i < a.length; i++) {
    const at = `${name} input #${i} (${inputs[i].hostTimeUs} µs)`;
    assert.equal(b[i].state, a[i].state, `${at}: state`);
    assert.equal(b[i].control, a[i].control, `${at}: control`);
    assert.ok(Math.abs(b[i].position + a[i].position) < 1e-6, `${at}: position ${b[i].position} against ${a[i].position}`);
  }
  return a;
}

// runCore's updates → the state machine's inputs (playRatio defaults to expectedRatio).
const inputsOf = (run) => run.updates.map((u) => ({ ratio: u.ratio, hostTimeUs: u.t, expectedRatio: u.expectedRatio,
  ticks: u.ticks, untrusted: u.untrusted }));

test("D29: a negative expectedRatio is an update, not malformed input", () => {
  const sm = P.createStateMachine();
  const res = plain(sm.update({ ratio: -1, hostTimeUs: 0, expectedRatio: -1, ticks: 0 }));
  assert.equal(sm.stats().malformed, 0);
  assert.equal(sm.stats().updates, 1);
  assert.equal(res.state, "stopped");
});

test("D29: reverse is the mirror of forward on the census takes: backspin 18, held 31 (same states, control, -position)", () => {
  for (const [take, deck] of [["18-motor-d1-backspin.jsonl", 1], ["31-motor-d2-hold.jsonl", 2]]) {
    const run = runCore(P, readJsonl(CENSUS(take)), { deck, expected: [{ t_us: 0, e: 1 }] });
    const a = assertMirrored(take, undefined, inputsOf(run));
    assert.ok(a.some((x) => x.state === (deck === 1 ? "backspin" : "held")), `${take} reaches its state`);
  }
});

test("D29: the mirror holds with RETARGET_MS on and expectedRatio following census 23's pitch fader", () => {
  const recs = readJsonl(CENSUS("23-pitch-d1.jsonl"));
  const config = { RETARGET_MS: 200 };
  const run = runCore(P, recs, { expected: faderExpected(P, recs, { delayMs: 35 }), stateMachine: config });
  assert.ok(new Set(run.updates.map((u) => u.expectedRatio)).size > 100, "the fader moves expectedRatio");
  assertMirrored("23", config, inputsOf(run));
});

test("D29: the mirror holds through a D24 stall: the burst's ticks absorbed backwards as they are forwards", () => {
  assertMirrored("stall80", undefined, inputsOf(runCore(P, files.stall80, { expected: [{ t_us: 0, e: 1 }] })));
  // The scripted D24 case (absorbs forward ticks up to the clock's advance; backward motion counts), mirrored.
  const inputs = [];
  let t = 0, ticks = 0;
  for (let i = 0; i < 400; i++) inputs.push({ ratio: 1, hostTimeUs: (t += 1000), expectedRatio: 1, ticks: (ticks += 2) });
  for (let k = 1; k <= 3; k++) inputs.push({ ratio: k < 3 ? 1 : 0.008, hostTimeUs: (t += 20000), expectedRatio: 1, ticks });
  for (let k = 0; k < 10; k++) inputs.push({ ratio: 0.008, hostTimeUs: (t += 1000), expectedRatio: 1, ticks });
  for (const n of [100, 50, 150, 200, 190]) {
    inputs.push({ ratio: 0.15, hostTimeUs: (t += 100), expectedRatio: 1, ticks: ticks + n, untrusted: n === 100 });
  }
  const a = assertMirrored("scripted D24", undefined, inputs);
  const take = a[412].position;
  assert.equal(a[412].state, "held");
  assert.deepEqual(a.slice(413).map((x) => Math.round((x.position - take) * 1e6) / 1e6 + 0), [0, -50, 10, 60, 50]);
});

test("D29: the mirror holds for every stall length, 40-150 ms, where T7 fires on the burst's untrusted sample too", () => {
  for (const stallMs of [40, 55, 60, 65, 70, 75, 80, 100, 150]) {
    const recs = readJsonl(synth.generate({ rpm: 33.333, seed: 9, segments: [
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "stall-burst", stallMs, ratio: 1, seconds: 1, jitterTicks: 1 },
      { kind: "constant", ratio: 1, seconds: 1, jitterTicks: 1 },
    ] }));
    assertMirrored(`${stallMs} ms stall`, undefined, inputsOf(runCore(P, recs, { expected: [{ t_us: 0, e: 1 }] })));
  }
});

test("D29: forward → stopped → reverse keeps the track position continuous, and reverse settles at speed", () => {
  const sm = P.createStateMachine();
  let t = 0, ticks = 0, last = null, maxStep = 0;
  const step = (r, e) => {
    ticks += r * 2; // 1 ms at 2000 ticks/s per unit ratio
    const res = plain(sm.update({ ratio: r, hostTimeUs: (t += 1000), expectedRatio: e, ticks: Math.round(ticks) }));
    if (last !== null) maxStep = Math.max(maxStep, Math.abs(res.position - last.position));
    last = res;
    return res;
  };
  for (let i = 0; i < 1500; i++) step(1, 1);
  assert.equal(last.state, "motor_at_speed");
  for (let i = 0; i < 1500; i++) step(Math.max(0, 1 - i / 300), 0);
  assert.equal(last.state, "stopped");
  for (let i = 0; i < 1500; i++) step(-Math.min(1, i / 300), -1);
  assert.equal(last.state, "motor_at_speed");
  assert.ok(maxStep <= 3, `largest position step ${maxStep} ticks in 1 ms`);
  assert.equal(sm.stats().malformed, 0);
});

test("D29: with the motor reversed, a forward push past -BACKSPIN_RATIO is the backspin, a backward one is not", () => {
  const g = rig();
  g.run(1500, { r: -1, e: -1 });
  assert.equal(g.last().state, "motor_at_speed");
  g.run(30, { r: -1.8, e: -1 });
  assert.notEqual(g.last().state, "backspin", "pushed along the motor's direction");
  g.run(1500, { r: -1, e: -1 });
  assert.equal(g.last().state, "motor_at_speed");
  g.run(30, { r: 0.6, e: -1 });
  assert.equal(g.last().state, "backspin");
  g.run(30, { r: 0.3, e: -1 });
  assert.equal(g.last().state, "scratching", "T3 at -BACKSPIN_EXIT_RATIO");
});
