// Measures the speed estimator's two candidate filters (α-β and 1-Euro) on the synthetic motion scripts and the
// real quick capture, and grid-searches their parameters on constant33 + step only (M4-05). The numbers in
// docs/plans/2026-10-19-M4-platter-core.md, Filter choice (D22), come from `node tests/helpers/filter-bench.mjs`;
// tests/platter-speed.test.mjs checks the default against the plan's pick rule with the same measure().
import { fileURLToPath } from "node:url";
import { readJsonl } from "../../tools/lib/jsonl.mjs";
import { parseScript, createMotion } from "../../tools/lib/synth-platter.mjs";
import { loadPlatter } from "./load-platter.mjs";
import { synthDir, readMotion } from "./synth.mjs";
import { runEstimator } from "./run-core.mjs";

export const CAPTURE = fileURLToPath(new URL("../../captures/2026-10-19-quick/platter.jsonl", import.meta.url));
const STEP_US = 2000000;
const SCRATCH = { fromUs: 1100000, toUs: 2900000 }; // the scratch segment (1-3 s) without its edges

// Generates every input once: { constant33, constant45, step, scratch, dropped, twin, capture } (records), and
// cleanup().
export function benchInputs() {
  const synth = synthDir("filter-bench-");
  const files = {};
  for (const name of ["constant33", "constant45", "step", "scratch"]) files[name] = readJsonl(synth.generate(name));
  files.dropped = readJsonl(synth.generate("drop-and-burst"));
  const twin = readMotion("drop-and-burst");
  twin.segments = twin.segments.map((s) => (s.kind === "drop" ? { ...s, percent: 0 } : s));
  files.twin = readJsonl(synth.generate(twin));
  files.capture = readJsonl(CAPTURE);
  return { files, cleanup: () => synth.cleanup() };
}

const inRange = (out, fromUs, toUs = Infinity) => out.filter((r) => r.t >= fromUs && r.t < toUs);
const peak = (rs, want) => Math.max(...rs.map((r) => Math.abs(r.ratio - want)));
const sd = (xs) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

// Steady state: peak and sd of |ratio - 1| after 50 ms, and the range of the 50 ms means of the ratio.
function steady(out, fromUs, toUs = Infinity) {
  const rs = inRange(out, fromUs, toUs);
  const means = [];
  for (let t = fromUs; t + 50000 <= Math.min(toUs, rs.at(-1).t); t += 50000) {
    const w = rs.filter((r) => r.t >= t && r.t < t + 50000).map((r) => r.ratio);
    if (w.length > 0) means.push(w.reduce((a, b) => a + b, 0) / w.length);
  }
  return {
    peak: peak(rs, 1),
    sd: sd(rs.map((r) => r.ratio)),
    windows50: { min: Math.min(...means), max: Math.max(...means) },
  };
}

// ms after the step until the ratio stays within ±tol of 0.5.
function settleMs(out, tol) {
  let last = STEP_US;
  for (const r of inRange(out, STEP_US)) if (Math.abs(r.ratio - 0.5) > tol) last = r.t;
  return (last - STEP_US) / 1000;
}

// The time shift (ms, 0-50 in 0.5 steps) that best fits the estimate to the true ratio, and the peak error at it
// and at no shift. Real samples only.
function scratchFit(out, motion) {
  const all = inRange(out, SCRATCH.fromUs, SCRATCH.toUs);
  const rs = all.filter((r) => !r.heartbeat);
  let best = { lagMs: 0, sse: Infinity };
  for (let lag = 0; lag <= 50; lag += 0.5) {
    let sse = 0;
    for (const r of rs) sse += (r.ratio - motion.ratioAt(r.t / 1e6 - lag / 1000)) ** 2;
    if (sse < best.sse) best = { lagMs: lag, sse };
  }
  const err = (lag) => Math.max(...rs.map((r) => Math.abs(r.ratio - motion.ratioAt(r.t / 1e6 - lag / 1000))));
  const untimed = rs.filter((r) => !r.timed).length;
  // Readings T1 would take for a backspin (r < -0.5) while the record wasn't below -0.4 then or 10 ms before,
  // heartbeats included.
  const falseBackspin = all.filter((r) => r.ratio < -0.5 && motion.ratioAt(r.t / 1e6) > -0.4 &&
    motion.ratioAt(r.t / 1e6 - 0.01) > -0.4).length;
  return { lagMs: best.lagMs, peakErrAtLag: err(best.lagMs), peakErr: err(0), falseBackspin, untimed, samples: rs.length };
}

function maxDiffVsTwin(a, b) {
  let max = 0, j = 0;
  for (const r of a) {
    while (j + 1 < b.length && b[j + 1].t <= r.t) j++;
    if (r.t >= 50000) max = Math.max(max, Math.abs(r.ratio - b[j].ratio));
  }
  return max;
}

// Everything the plan's "Measured per filter" lists, for one estimator config.
export function measure(P, files, config = {}, { full = true } = {}) {
  const run = (name, extra = {}) => runEstimator(P, files[name], { ...config, ...extra }).out;
  const step = run("step");
  const m = {
    constant33: steady(run("constant33"), 50000),
    stepSettleMs02: settleMs(step, 0.02),
    stepSettleMs01: settleMs(step, 0.01),
  };
  if (!full) return m;
  const scratchMotion = createMotion(parseScript(readMotion("scratch")));
  m.constant45 = steady(run("constant45", { rpm: P.DEFAULTS.RPM_45 }), 50000);
  m.scratch = scratchFit(run("scratch"), scratchMotion);
  m.dropMaxDiff = maxDiffVsTwin(run("dropped"), run("twin"));
  m.capture = steady(run("capture"), 20000000, 36000000);
  return m;
}

// Grid search on constant33 + step only: the fastest settle to ±0.01 whose constant33 peak stays within half the
// ±0.002 acceptance (0.001); ties go to the smaller peak.
export const GRIDS = {
  "alpha-beta": () => {
    const out = [];
    for (const a of [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
      for (const b of [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5]) {
        if (4 - 2 * a - b > 0) out.push({ FILTER: "alpha-beta", AB_ALPHA: a, AB_BETA: b }); // stable
      }
    }
    return out;
  },
  "one-euro": () => {
    const out = [];
    for (const fc of [1, 2, 5, 10, 20, 50]) {
      for (const beta of [0, 0.1, 1, 10, 100]) {
        for (const dc of [1, 5, 20]) {
          out.push({ FILTER: "one-euro", EURO_MIN_CUTOFF_HZ: fc, EURO_BETA: beta, EURO_D_CUTOFF_HZ: dc });
        }
      }
    }
    return out;
  },
};

export function gridSearch(P, files, name) {
  const rows = GRIDS[name]().map((config) => ({ config, ...measure(P, files, config, { full: false }) }));
  const ok = rows.filter((r) => r.constant33.peak <= 0.001);
  ok.sort((x, y) => x.stepSettleMs01 - y.stepSettleMs01 || x.constant33.peak - y.constant33.peak);
  return { best: ok[0] ?? null, rows };
}

// The plan's pick rule: the smaller scratch lag; within 1 ms, α-β.
export function pick(ab, euro) {
  return euro.scratch.lagMs < ab.scratch.lagMs - 1 ? "one-euro" : "alpha-beta";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const P = loadPlatter();
  const { files, cleanup } = benchInputs();
  try {
    const results = {};
    for (const name of Object.keys(GRIDS)) {
      const { best, rows } = gridSearch(P, files, name);
      const within = rows.filter((r) => r.constant33.peak <= 0.001);
      console.log(`${name}: ${rows.length} configs, ${within.length} within peak 0.001`);
      console.log("  best", JSON.stringify(best?.config));
      for (const r of within.sort((x, y) => x.stepSettleMs01 - y.stepSettleMs01).slice(0, 5)) {
        console.log("   ", JSON.stringify(r.config), "peak", r.constant33.peak.toFixed(5),
          "settle", r.stepSettleMs02, r.stepSettleMs01);
      }
      results[name] = { config: best.config, ...measure(P, files, best.config) };
    }
    const defaults = { FILTER: undefined };
    results.default = { config: defaults, ...measure(P, files) };
    console.log(JSON.stringify(results, null, 1));
    console.log("pick:", pick(results["alpha-beta"], results["one-euro"]));
  } finally {
    cleanup();
  }
}
