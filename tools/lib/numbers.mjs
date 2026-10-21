// Small numeric helpers shared by the M3 tools.

// A plain non-negative decimal: "5", "5.", "5.25", ".25"; no sign, exponent or "Infinity".
export const DECIMAL = /^(\d+(\.\d*)?|\.\d+)$/;

export const median = (a) => {
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
