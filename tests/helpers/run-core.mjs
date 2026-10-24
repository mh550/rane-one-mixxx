// Runs capture-format records (a real capture or tools/synth-platter output) through the platter core's decoder
// and speed estimator the way the glue and tools/platter-run do: every message is fed with its t_us, and every
// HEARTBEAT_US of t_us a heartbeat is pushed after flush(), unless a CC is still waiting for its pitch bend.
// The loop is tools/lib/platter-run.mjs (runCore), which also runs the state machine; this keeps the estimator's view.
// Spec: docs/plans/2026-10-19-M4-platter-core.md, Decoder (Pairing) and Speed estimator (Heartbeat).
import { runCore, HEARTBEAT_US } from "../../tools/lib/platter-run.mjs";

export { HEARTBEAT_US };

// records → [{ t, ticks, ratio, timed, heartbeat, untrusted }] (t in µs, one entry per push; untrusted: the
// decoder's flag for a sample with no device time behind it), plus the estimator's stats. deck: 1 (default) or 2.
export function runEstimator(P, records, config = undefined, deck = 1) {
  const run = runCore(P, records, { estimator: config, deck });
  const out = run.updates.map((u) => ({ t: u.t, ticks: u.ticks, ratio: u.ratio, timed: u.timed,
    heartbeat: u.heartbeat, untrusted: u.untrusted }));
  return { out, stats: run.stats, decoderStats: run.decoderStats };
}
