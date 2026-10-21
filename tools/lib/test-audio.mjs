// Test signals for M3's measurements, as Float64Array samples in [-1, 1] (tools/lib/wav.mjs writes them).
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "make-test-audio".

export const dbToAmplitude = (db) => 10 ** (db / 20);

// A sine of `freq` Hz, optionally frequency-modulated: the instantaneous frequency is exactly
// freq · (1 + D · sin(2π fmRate t)) with D = fmDepth / 100, so fmDepth is the peak deviation in percent.
// The phase is the integral of that, φ(t) = 2π freq t + (freq D / fmRate)(1 − cos(2π fmRate t)), never
// sin(2π f(t) t), whose deviation grows with t. φ(0) = 0: the tone starts at a zero crossing.
export function tone({ rate, frames, freq, amplitude, fmDepth = 0, fmRate = 4 }) {
  const x = new Float64Array(frames);
  const d = fmDepth / 100;
  const k = d ? (freq * d) / fmRate : 0;
  for (let n = 0; n < frames; n++) {
    const t = n / rate;
    x[n] = amplitude * Math.sin(2 * Math.PI * freq * t + k * (1 - Math.cos(2 * Math.PI * fmRate * t)));
  }
  return x;
}

// A 1 ms rectangular click (round(rate / 1000) samples) at `amplitude`, starting at sample round(k · 60/bpm · rate)
// for every beat k whose whole click fits; silence elsewhere.
export function clicks({ rate, frames, bpm, amplitude }) {
  const x = new Float64Array(frames);
  const width = Math.round(rate / 1000);
  for (let k = 0; ; k++) {
    const start = Math.round(((k * 60) / bpm) * rate);
    if (start + width > frames) break;
    x.fill(amplitude, start, start + width);
  }
  return x;
}
