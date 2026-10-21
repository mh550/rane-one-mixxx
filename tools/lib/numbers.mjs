// Small numeric helpers shared by the M3 and M4 tools.

// A plain non-negative decimal: "5", "5.", "5.25", ".25"; no sign, exponent or "Infinity".
export const DECIMAL = /^(\d+(\.\d*)?|\.\d+)$/;

export const median = (a) => {
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// "33", "33.", "33.0", "33.3", "33.33", "33.333", … (trailing zeros too: "33.30") and "100/3" are exactly 100/3 (a literal
// 33.333 is 1.0e-5 low: 3 ms of fake drift over 5 min; 33.0 is 1 % low, review M3 #4); any other positive decimal
// is taken as given. → number, or null if it isn't one.
export function parseRpm(s) {
  if (s === "100/3" || /^33(\.(3+0*|0*))?$/.test(s)) return 100 / 3;
  if (!DECIMAL.test(s)) return null;
  const v = Number(s);
  return v > 0 ? v : null;
}
