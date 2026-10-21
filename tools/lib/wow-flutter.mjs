// Wow and flutter of a recorded test tone: rising zero crossings with linear interpolation, per-cycle frequency,
// a high-pass whose passband starts at 0.5 Hz (removes the pitch offset), then peak and RMS deviation in percent.
// Unweighted (D12). Pure: samples in, numbers out; tools/wow-flutter does the file and the printing.
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "wow-flutter algorithm" (steps 1–10 are numbered there).

const MIN_RMS = 1e-3; // -60 dBFS
const BAD_PERIOD = 0.05; // a cycle more than 5 % off the median period is bad
const BAD_PEAK = 0.5; // … or one whose peak is below half the median cycle peak
const GUARD = 2; // cycles excluded on each side of a bad one
const SPEED_RUN = 3; // … unless it is one of this many or more full-level cycles off the same way: a speed change
const EDGE_S = 2; // skipped at each end of the tone (filter edges), down to 1 s so a 5 s tone still has a window
const MIN_GOOD_S = 3;
const LOUD_S = 1; // the tone's level: the quietest of the loudest cycles that together last this long
const GATE = 0.1; // cycles 20 dB below that are not the tone (noise floor, silence): trimmed at the ends
const MIN_HZ = 20; // below this the cycles are too slow for the 0.2 Hz filter and too few to measure
const WINDOW_S = 1;
const HOP_S = 0.1;
const HP_CORNER_HZ = 0.2; // -3 dB corner of one pass; run twice, 0.5 Hz keeps 97.5 % (D12)
const PAD_S = 3;

const median = (a) => {
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const noSignal = (reason) => ({ signal: false, reason });

// x: one channel's samples in [-1, 1]; rate in Hz. → { signal: true, mean_hz, peak_pct, rms_pct,
// worst: { start_s, peak_pct, rms_pct }, dropouts, cycles } or { signal: false, reason }. Never throws on samples.
export function analyze(x, rate) {
  const n = x.length;
  // 1. Level (of the signal without its DC). 2. DC, subtracted on the fly so a long recording isn't copied.
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < n; i++) {
    sum += x[i];
    sum2 += x[i] * x[i];
  }
  const dc = n ? sum / n : 0;
  const level = n ? Math.sqrt(Math.max(0, sum2 / n - dc * dc)) : 0;
  if (!Number.isFinite(level)) return noSignal("the samples are not all finite");
  if (level < MIN_RMS) return noSignal(`rms ${level ? (20 * Math.log10(level)).toFixed(1) : "-inf"} dBFS, below -60`);

  // 3. Rising crossings y[i] < 0 ≤ y[i+1], in samples. 4. Each cycle's peak |y| between its two crossings.
  const cross = [];
  const peaks = [];
  let peak = 0;
  for (let i = 0; i + 1 < n; i++) {
    const a = x[i] - dc;
    const b = x[i + 1] - dc;
    peak = Math.max(peak, Math.abs(a));
    if (a < 0 && b >= 0) {
      if (cross.length) peaks.push(peak);
      cross.push(i + a / (a - b));
      peak = 0;
    }
  }
  if (cross.length < 4) return noSignal(`${Math.max(cross.length - 1, 0)} cycles`);

  // The tone is the cycles above GATE times its level; before its first and after its last such cycle is
  // something else (a noise floor makes many more crossings than the tone), so it is cut off, not a dropout.
  const byPeak = [...peaks.keys()].sort((a, b) => peaks[b] - peaks[a]);
  let ref = 0;
  for (let j = 0, s = 0; j < byPeak.length && s < LOUD_S * rate; j++) {
    ref = peaks[byPeak[j]];
    s += cross[byPeak[j] + 1] - cross[byPeak[j]];
  }
  const loud = (k) => peaks[k] >= GATE * ref;
  let first = 0;
  while (!loud(first)) first++;
  let last = peaks.length - 1;
  while (!loud(last)) last--;
  cross.splice(last + 2);
  cross.splice(0, first);
  peaks.splice(last + 1);
  peaks.splice(0, first);
  const cycles = peaks.length;
  if (cycles < 3) return noSignal(`${cycles} cycles above the noise`);
  const period = new Float64Array(cycles);
  for (let k = 0; k < cycles; k++) period[k] = (cross[k + 1] - cross[k]) / rate;

  // 5. Bad cycles; each run of them is one dropout. They and GUARD cycles each side are excluded. The medians
  // are the tone's: quiet cycles inside it (a long gap) mustn't outvote it. A run of SPEED_RUN or more cycles, all
  // at full level and all off the same way, is the speed changing (flutter), not a gap: a gap or a dropped or
  // repeated block gives one or two odd cycles (review M3 #1: an 8 % step for 50 ms read 0.0000 %).
  const medPeriod = median(period.filter((_, k) => loud(k)));
  const medPeak = median(peaks.filter((_, k) => loud(k)));
  const off = (k) => period[k] / medPeriod - 1;
  const quiet = (k) => peaks[k] < BAD_PEAK * medPeak;
  const bad = new Uint8Array(cycles);
  for (let k = 0; k < cycles; k++) bad[k] = Math.abs(off(k)) > BAD_PERIOD || quiet(k) ? 1 : 0;
  let dropouts = 0;
  for (let k = 0; k < cycles; ) {
    if (!bad[k]) {
      k++;
      continue;
    }
    let e = k;
    let speed = true;
    for (; e < cycles && bad[e]; e++) speed &&= !quiet(e) && Math.sign(off(e)) === Math.sign(off(k));
    if (speed && e - k >= SPEED_RUN) bad.fill(0, k, e);
    else dropouts++;
    k = e;
  }
  const excluded = new Uint8Array(cycles);
  for (let k = 0; k < cycles; k++) {
    if (bad[k]) excluded.fill(1, Math.max(0, k - GUARD), Math.min(cycles, k + GUARD + 1));
  }

  // 6. Mean frequency over the good cycles.
  let good = 0;
  let goodS = 0;
  for (let k = 0; k < cycles; k++) {
    if (!excluded[k]) {
      good++;
      goodS += period[k];
    }
  }
  if (goodS < MIN_GOOD_S) return noSignal(`${goodS.toFixed(3)} s of good cycles, need ${MIN_GOOD_S}`);
  const meanHz = good / goodS;
  if (!(meanHz >= MIN_HZ)) return noSignal(`mean ${meanHz.toFixed(3)} Hz is below ${MIN_HZ} Hz`);

  // 7. Deviation per cycle, excluded cycles bridged linearly between their good neighbours (held at the ends).
  const d = new Float64Array(cycles);
  let prev = -1;
  for (let k = 0; k <= cycles; k++) {
    if (k < cycles && excluded[k]) continue;
    if (k < cycles) d[k] = 1 / period[k] / meanHz - 1;
    for (let j = prev + 1; j < k; j++) {
      d[j] = prev < 0 ? d[k] : k === cycles ? d[prev] : d[prev] + ((d[k] - d[prev]) * (j - prev)) / (k - prev);
    }
    prev = k;
  }

  // 8. High-pass, treating the cycles as uniformly sampled at the mean frequency.
  const f = highPass(d, meanHz);

  // 9. Statistics over whole good cycles at least `edge` from either end of the tone. Times are in the file's.
  // The filter rings for about 1 s after an edge (0.1 % at 0.5 Hz read 0.1055 % with a 1 s edge, review M3 #2), so
  // the edge is EDGE_S, shortened (never below 1 s) to leave a whole window and a hop in a short tone.
  const start = (k) => cross[k] / rate;
  const edge = Math.min(EDGE_S, Math.max(1, (start(cycles) - start(0) - WINDOW_S) / 2 - HOP_S));
  const from = start(0) + edge;
  const to = start(cycles) - edge;
  const used = (k) => !excluded[k] && start(k) >= from && start(k + 1) <= to;
  const firstFrom = (s) => { // the first cycle starting at or after s (cycle starts increase)
    let lo = 0;
    let hi = cycles;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (start(mid) < s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const stats = (from, to) => {
    let m = 0;
    let s2 = 0;
    let c = 0;
    for (let k = firstFrom(from); k < cycles && start(k) < to; k++) {
      if (!used(k)) continue;
      m = Math.max(m, Math.abs(f[k]));
      s2 += f[k] * f[k];
      c++;
    }
    return c ? { peak_pct: 100 * m, rms_pct: 100 * Math.sqrt(s2 / c) } : null;
  };
  const all = stats(from, to);
  if (!all) return noSignal(`no good cycles more than ${+edge.toFixed(2)} s from the ends of the tone`);

  // 10. Worst 1 s window by RMS, starting on the file's 0.1 s grid, inside the same bounds.
  let worst = null;
  for (let j = Math.ceil(from / HOP_S - 1e-9); ; j++) {
    const s = Math.round(j * HOP_S * 10) / 10;
    if (s + WINDOW_S > to + 1e-9) break;
    const w = stats(s, s + WINDOW_S);
    if (w && (!worst || w.rms_pct > worst.rms_pct)) worst = { start_s: s, ...w };
  }
  if (!worst) return noSignal(`no whole ${WINDOW_S} s window between the ${+edge.toFixed(2)} s edges`);

  const result = { signal: true, mean_hz: meanHz, ...all, worst, dropouts, cycles };
  if (![meanHz, all.peak_pct, all.rms_pct, worst.peak_pct, worst.rms_pct].every(Number.isFinite)) {
    return noSignal("the measurement is not finite");
  }
  return result;
}

// 2nd-order Butterworth high-pass (RBJ cookbook, Q = 1/√2, corner `corner` Hz) on a series sampled at `fs` Hz,
// run forward then backward (zero phase, net gain |H|²). Both ends get PAD_S of even (mirror) reflection, and each
// pass starts in the steady state for its first sample, so a constant comes out as 0. Not scipy's odd reflection
// (2·d0 − d_k): that moves the pad's mean by 2·(d0 − mean) when the series starts mid-wow, and the filter's
// ringing from that step reached 0.118 % on a 0.1 % tone (review M3-03 #1).
export function highPass(d, fs, corner = HP_CORNER_HZ) {
  const n = d.length;
  if (n === 0) return new Float64Array(0);
  const w0 = (2 * Math.PI * corner) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2; // sin(w0) / (2Q)
  const a0 = 1 + alpha;
  const b0 = (1 + cos) / 2 / a0;
  const b1 = -(1 + cos) / a0;
  const b2 = b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;

  const pad = Math.min(Math.round(PAD_S * fs), n - 1);
  const ext = new Float64Array(n + 2 * pad);
  for (let j = 0; j < pad; j++) ext[j] = d[pad - j];
  ext.set(d, pad);
  for (let j = 0; j < pad; j++) ext[pad + n + j] = d[n - 2 - j];

  // Transposed direct form II, its state set so that a constant input ext[first] gives output 0 from the start.
  const pass = (from, step) => {
    const x0 = ext[from];
    let z1 = (b1 + b2) * x0;
    let z2 = b2 * x0;
    for (let i = from; i >= 0 && i < ext.length; i += step) {
      const x = ext[i];
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      ext[i] = y;
    }
  };
  pass(0, 1);
  pass(ext.length - 1, -1);
  return ext.slice(pad, pad + n);
}
