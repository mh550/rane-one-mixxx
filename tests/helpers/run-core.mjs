// Runs capture-format records (a real capture or tools/synth-platter output) through the platter core's decoder
// and speed estimator the way the glue and tools/platter-run will: every message is fed with its t_us, and every
// HEARTBEAT_US of t_us a heartbeat is pushed after flush(), unless a CC is still waiting for its pitch bend.
// Spec: docs/plans/2026-10-19-M4-platter-core.md, Decoder (Pairing) and Speed estimator (Heartbeat).
export const HEARTBEAT_US = 20000;

// records → [{ t, ticks, ratio, timed, heartbeat, untrusted }] (t in µs, one entry per push; untrusted: the
// decoder's flag for a sample with no device time behind it), plus the estimator's stats.
export function runEstimator(P, records, config = undefined) {
  const dec = P.createDecoder();
  const est = P.createSpeedEstimator(config);
  const out = [];
  let lastTicks = null;
  let nextBeat = records.length > 0 ? records[0].t_us + HEARTBEAT_US : 0;
  const push = (sample, heartbeat) => {
    const r = est.push(sample);
    out.push({ t: sample.hostTimeUs, ticks: sample.ticks, ratio: r.ratio, timed: r.timed, heartbeat,
      untrusted: sample.untrusted === true });
  };
  const beat = (t) => {
    const s = dec.flush(t);
    if (s !== null) {
      lastTicks = s.ticks;
      push(s, false);
    }
    if (!dec.pending() && lastTicks !== null) push({ ticks: lastTicks, timer: null, hostTimeUs: t }, true);
  };
  for (const r of records) {
    while (nextBeat <= r.t_us) {
      beat(nextBeat);
      nextBeat += HEARTBEAT_US;
    }
    const b = Buffer.from(r.bytes, "hex");
    if (b.length !== 3) continue;
    const s = dec.feed(b[0], b[1], b[2], r.t_us);
    if (s !== null) {
      lastTicks = s.ticks;
      push(s, false);
    }
  }
  return { out, stats: est.stats(), decoderStats: dec.stats() };
}
