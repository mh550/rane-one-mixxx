// Every platter take of the 2026-10-23 census through tools/platter-run (M5-08): the deck and the expectedRatio each
// take needs to read as what Michael played, and one summary per take (states in order, control flips under 20 ms).
// The arguments are tools/platter-run's own (parsed by tools/lib/platter-run-cli.mjs), so each row re-runs alone as
// `tools/platter-run captures/2026-10-23-census/<file> <args>`.
// Why each --expected: the takes' note 0 presses (Play, docs/research/2026-10-24-census-analysis.md § Motor) toggle
// the motor, but 17, 18, 19, 31, 32 and 33 begin with the motor already running (31's on/off at 0.000 s is a press
// from before the port opened, § Not data); 15 and 17 ran with deck 1's reverse pad on, so the motor turns at -1
// (D29); 23 and 24 follow the pitch fader 35 ms late (D27, FADER_LAG_MS). Press times are the note-ons'
// (`tools/take-events <take> --no-platter`). 16 and 22 are not data (§ Not data).
// Spec: docs/plans/2026-10-24-M5-truth.md, Questions row 6 and Tool changes.
import { readJsonl } from "./jsonl.mjs";
import { parseRunArgs, platterRun } from "./platter-run-cli.mjs";

const CLOCK_STATES = new Set(["stopped", "motor_at_speed"]);

export const CENSUS_DIR = "captures/2026-10-23-census";

export const TAKES = Object.freeze([
  ["07-hand-d1-slow.jsonl", "--deck 1"],
  ["08-hand-d1-fast.jsonl", "--deck 1"],
  ["09-hand-d1-ten.jsonl", "--deck 1"],
  ["10-hand-d1-touch.jsonl", "--deck 1"],
  ["11-hand-d1-alt.jsonl", "--deck 1"],
  ["12-hand-d2-slow.jsonl", "--deck 2"],
  ["13-hand-d2-ten.jsonl", "--deck 2"],
  ["14-hand-d2-touch.jsonl", "--deck 2"],
  ["15-motor-d1-33.jsonl", "--deck 1 --expected 0:0,1.773677:-1"],
  ["17-motor-d1-hold.jsonl", "--deck 1 --expected 0:-1"],
  ["18-motor-d1-backspin.jsonl", "--deck 1 --expected 0:1"],
  ["19-motor-d1-stop-min.jsonl", "--deck 1 --expected 0:1,7.042559:0"],
  ["20-motor-d1-stop-max.jsonl", "--deck 1"],
  ["21-motor-d2-33.jsonl", "--deck 2"],
  ["23-pitch-d1.jsonl", "--deck 1 --expected fader:35"],
  ["24-pitch-d2.jsonl", "--deck 2 --expected fader:35"],
  ["25-motor-toggle.jsonl", "--deck 1"],
  ["26-strip.jsonl", "--deck 1"],
  ["29-hand-d2-fast.jsonl", "--deck 2"],
  ["30-hand-d2-alt.jsonl", "--deck 2"],
  ["31-motor-d2-hold.jsonl", "--deck 2 --expected 0:1"],
  ["32-motor-d2-backspin.jsonl", "--deck 2 --expected 0:1"],
  ["33-motor-d2-stop-min.jsonl", "--deck 2 --expected 0:1,8.912328:0"],
  ["34-motor-d2-stop-max.jsonl", "--deck 2"],
].map(([file, args]) => Object.freeze({ file, args: Object.freeze(args.split(" ")) })));

// One take's run → { file, args, end_s, states: [{ t_s, state }], presses: [t_s], toPlatter, glitches: [{ t_s,
// ms, from, to }], decoder }: every state change with its time (the first update's included), the deck's note 0
// presses, how many times control went from the clock to the platter, and the decoder's stats.
export function summarize(file, args, recs, res) {
  const r3 = (us) => Math.round(us / 1000) / 1000;
  const states = [], presses = [];
  let toPlatter = 0;
  for (const c of res.changes) {
    if (c.kind === "press") presses.push(r3(c.t_us));
    if (c.kind !== "state") continue;
    states.push({ t_s: r3(c.t_us), state: c.state });
    if (CLOCK_STATES.has(c.from) && c.control === "platter") toPlatter++;
  }
  return {
    file, args: [...args], end_s: recs.length > 0 ? r3(recs[recs.length - 1].t_us) : 0, states, presses, toPlatter,
    glitches: res.glitches.map((g) => ({ t_s: r3(g.t_us), ms: g.ms, from: g.from, to: g.to })),
    decoder: res.run.decoderStats,
  };
}

// Runs every take of TAKES found in dir → [summary]. Throws the reader's error for an unreadable take.
export function runAll(P, dir) {
  return TAKES.map(({ file, args }) => {
    const opts = parseRunArgs(args);
    if (opts.error !== undefined) throw new Error(`${file}: ${opts.error}`);
    const recs = readJsonl(`${dir}/${file}`);
    return summarize(file, args, recs, platterRun(P, recs, opts));
  });
}

// summary → one line: take, arguments, glitch count, takeovers, decoder counts, then the states in order.
export function formatLine(s) {
  const d = s.decoder;
  const seq = [];
  let k = 0;
  for (const st of s.states) {
    while (k < s.presses.length && s.presses[k] <= st.t_s) seq.push(`Play ${s.presses[k++].toFixed(3)}`);
    seq.push(`${st.state} ${st.t_s.toFixed(3)}`);
  }
  while (k < s.presses.length) seq.push(`Play ${s.presses[k++].toFixed(3)}`);
  const g = s.glitches.map((x) => ` [${x.t_s.toFixed(3)} s ${x.from} -> ${x.to} ${x.ms} ms]`).join("");
  return `${s.file.slice(0, 2)} ${s.args.join(" ")} | glitches ${s.glitches.length}${g} | to platter ${s.toPlatter} | ` +
    `${d.timerErrors} unwrap errors, ${d.untrustedTimers} untrusted, ${d.glitchMarkers} mis-timed | ` +
    `shrink ${d.maxShrink.toFixed(2)}x, after a gap ${d.maxGapShrink.toFixed(2)}x | end ${s.end_s.toFixed(3)} s | ` +
    seq.join(", ");
}
