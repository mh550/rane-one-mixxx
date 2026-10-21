// Platter-versus-playposition drift from a telemetry log (D11): how far Mixxx's play position has moved away from
// the track time the platter turned through, smoothed against the per-buffer lag of playposition, with jumps.
// Pure: text in, numbers out; tools/drift does the file, the deck choice and the printing.
// Spec: docs/plans/2026-10-19-M3-measurement.md, sections "Telemetry format" and "drift".

const REQUIRED = ["t_us", "ticks", "timer", "playposition", "rate_ratio", "mode"];
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

// One line's object → the reason it breaks D11, or null.
function invalid(obj) {
  for (const k of REQUIRED) if (!(k in obj)) return `missing "${k}"`;
  const { t_us, ticks, timer, playposition, rate_ratio, mode, deck, duration } = obj;
  const got = (v) => ` (got ${JSON.stringify(v)})`;
  if (!Number.isSafeInteger(t_us) || t_us < 0) return `"t_us" must be an integer ≥ 0${got(t_us)}`;
  if (!Number.isSafeInteger(ticks)) return `"ticks" must be an integer${got(ticks)}`;
  if (!Number.isSafeInteger(timer)) return `"timer" must be an integer${got(timer)}`;
  if (!isNumber(playposition)) return `"playposition" must be a finite number${got(playposition)}`;
  if (!isNumber(rate_ratio)) return `"rate_ratio" must be a finite number${got(rate_ratio)}`;
  if (mode !== "clock" && mode !== "platter") return `"mode" must be "clock" or "platter"${got(mode)}`;
  if (deck !== undefined && deck !== 1 && deck !== 2) return `"deck" must be 1 or 2${got(deck)}`;
  if (duration !== undefined && !(isNumber(duration) && duration > 0)) return `"duration" must be a positive number${got(duration)}`;
  return null;
}

// Telemetry text → { samples, warnings }. A sample is { line, t_us, ticks, playposition, rate_ratio, mode, deck,
// duration, backstep }. Throws Error("<path>:<line>: …") on a line that breaks D11. A t_us lower than the same
// deck's line before (the wall clock stepped back, NTP) is clamped to it with a warning, the sample gets backstep:
// true, and the step is carried into that deck's later lines, so one clock step is one warning and the spacing
// after it is kept. Each deck is checked on its own: deck 2 stamped just before deck 1 is not a step (review M3 #3).
// Unknown keys are ignored; a UTF-8 BOM, CRLF and a last line without its \n are accepted.
export function parseTelemetry(text, path) {
  const lines = text.replace(/^\ufeff/, "").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const samples = [];
  const warnings = [];
  const last = { 1: -Infinity, 2: -Infinity };
  const shift = { 1: 0, 2: 0 }; // µs added to a deck's lines since its clock stepped back
  for (let i = 0; i < lines.length; i++) {
    const where = `${path}:${i + 1}`;
    if (lines[i].trim() === "") throw new Error(`${where}: blank line`);
    let obj;
    try {
      obj = JSON.parse(lines[i]);
    } catch {
      throw new Error(`${where}: not JSON`);
    }
    if (obj === null || typeof obj !== "object" || Array.isArray(obj)) throw new Error(`${where}: not a JSON object`);
    const why = invalid(obj);
    if (why) throw new Error(`${where}: ${why}`);
    const deck = obj.deck ?? 1;
    let t_us = obj.t_us + shift[deck];
    const backstep = t_us < last[deck];
    if (backstep) {
      warnings.push(`${where}: t_us goes back ${last[deck] - t_us} µs; clamped to the line before`);
      shift[deck] += last[deck] - t_us;
      t_us = last[deck];
    }
    last[deck] = t_us;
    samples.push({
      line: i + 1, t_us, ticks: obj.ticks, playposition: obj.playposition, rate_ratio: obj.rate_ratio, mode: obj.mode,
      deck, duration: obj.duration, backstep,
    });
  }
  return { samples, warnings };
}

// "33", "33.0", "33.3", "33.33", "33.333", … (trailing zeros too: "33.30") and "100/3" are exactly 100/3 (a literal
// 33.333 is 1.0e-5 low: 3 ms of fake drift over 5 min; 33.0 is 1 % low, review M3 #4); any other positive decimal
// is taken as given. → number, or null if it isn't one.
export function parseRpm(s) {
  if (s === "100/3" || /^33(\.(3+|0)0*)?$/.test(s)) return 100 / 3;
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(s)) return null;
  const v = Number(s);
  return v > 0 ? v : null;
}

const median = (a) => {
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Medians of v over the index windows [lo[i], hi[i]), both non-decreasing in i; NaN for an empty window. One sorted
// window slides along, so a 1 kHz log costs n · window, not n · window · log(window).
function windowMedians(v, lo, hi) {
  const out = new Float64Array(lo.length);
  const sorted = [];
  const find = (x) => {
    let a = 0, b = sorted.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (sorted[m] < x) a = m + 1;
      else b = m;
    }
    return a;
  };
  let from = 0, to = 0; // the window held in `sorted`
  for (let i = 0; i < lo.length; i++) {
    if (lo[i] >= to) {
      sorted.length = 0;
      from = to = lo[i];
    }
    while (to < hi[i]) sorted.splice(find(v[to]), 0, v[to++]);
    while (from < lo[i]) sorted.splice(find(v[from++]), 1);
    const n = sorted.length, m = n >> 1;
    out[i] = n === 0 ? NaN : n % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
  }
  return out;
}

// For each i, the first index j with t[j] ≥ t[i] + d (strict: t[j] > t[i] + d), as an Int32Array.
function bound(t, d, strict) {
  const out = new Int32Array(t.length);
  let j = 0;
  for (let i = 0; i < t.length; i++) {
    while (j < t.length && (strict ? t[j] <= t[i] + d : t[j] < t[i] + d)) j++;
    out[i] = j;
  }
  return out;
}

// samples (one deck, in time order, ≥ 2) → { max_ms, final_ms, slope_ms_per_min, noise_ms, jumps: [{ t_s, size_ms }],
// samples, span_s, mean_rate_ratio, mode_changes, t_backsteps, series: [{ t_us, drift_ms }] }.
// raw_ms = 1000 · (mixxx_s − platter_s): positive means Mixxx is ahead of the platter.
export function analyzeDrift(samples, { trackSeconds, ticksPerRev = 3600, rpm = 100 / 3, smoothMs = 1000, jumpMs = 20 }) {
  const n = samples.length;
  if (n < 2) throw new Error(`drift needs at least 2 samples (got ${n})`);
  const s0 = samples[0];
  const secondsPerTick = 60 / rpm / ticksPerRev;
  const t = new Float64Array(n); // µs since the first sample
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    t[i] = s.t_us - s0.t_us;
    const platter_s = (s.ticks - s0.ticks) * secondsPerTick;
    const mixxx_s = (s.playposition - s0.playposition) * trackSeconds;
    raw[i] = 1000 * (mixxx_s - platter_s);
  }

  // Centred running median over smoothMs, minus the median over the first smoothMs.
  const S = smoothMs * 1000;
  let smooth, baseline;
  if (S === 0) {
    smooth = raw;
    baseline = raw[0];
  } else {
    const lo = bound(t, -S / 2, false), hi = bound(t, S / 2, true);
    smooth = windowMedians(raw, lo, hi);
    let k = 1;
    while (k < n && t[k] < S) k++;
    baseline = median(raw.subarray(0, k));
  }
  const drift = smooth.map((v) => v - baseline);

  // Jumps: the median over the smoothMs after a sample minus the median over the smoothMs before it. A run of
  // samples over jumpMs (one sign) is one jump; a clean step gives a plateau about smoothMs wide, so the jump's time
  // is the run's midpoint and its size the run's largest change. Only samples with at least smoothMs/2 of log on
  // each side count, so one lagged first or last line can't be a jump on its own. Two same-sign steps closer than
  // smoothMs merge into one jump, sized by the larger change.
  let before, after;
  if (S === 0) {
    before = raw.map((_, i) => (i === 0 ? NaN : raw[i - 1]));
    after = raw;
  } else {
    before = windowMedians(raw, bound(t, -S, false), Int32Array.from({ length: n }, (_, i) => i));
    after = windowMedians(raw, Int32Array.from({ length: n }, (_, i) => i), bound(t, S, false));
  }
  const jumps = [];
  let run = null;
  const close = () => {
    if (run) jumps.push({ t_s: (t[run.first] + t[run.last]) / 2e6, size_ms: run.size });
    run = null;
  };
  const edge = S / 2;
  for (let i = 0; i < n; i++) {
    const d = t[i] >= edge && t[n - 1] - t[i] >= edge ? after[i] - before[i] : NaN;
    if (!(Math.abs(d) > jumpMs)) {
      close();
      continue;
    }
    if (run && Math.sign(d) !== Math.sign(run.size)) close();
    if (!run) run = { first: i, last: i, size: d };
    run.last = i;
    if (Math.abs(d) > Math.abs(run.size)) run.size = d;
  }
  close();

  // Least-squares slope of raw_ms against t in minutes.
  let mt = 0, mr = 0;
  for (let i = 0; i < n; i++) {
    mt += t[i];
    mr += raw[i];
  }
  mt /= n;
  mr /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (t[i] - mt) * (raw[i] - mr);
    sxx += (t[i] - mt) ** 2;
  }
  const slope = sxx > 0 ? (sxy / sxx) * 60e6 : 0;

  let max = 0, rate = 0, modeChanges = 0, backsteps = 0;
  const resid = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    max = Math.max(max, Math.abs(drift[i]));
    resid[i] = Math.abs(raw[i] - smooth[i]); // around the smoothed curve, before the baseline is taken off
    rate += samples[i].rate_ratio;
    if (i > 0 && samples[i].mode !== samples[i - 1].mode) modeChanges++;
    if (samples[i].backstep) backsteps++;
  }
  return {
    max_ms: max, final_ms: drift[n - 1], slope_ms_per_min: slope, noise_ms: 1.4826 * median(resid), jumps,
    samples: n, span_s: t[n - 1] / 1e6, mean_rate_ratio: rate / n, mode_changes: modeChanges, t_backsteps: backsteps,
    series: samples.map((s, i) => ({ t_us: s.t_us, drift_ms: drift[i] })),
  };
}
