// tools/platter-run's options and run, shared with tools/platter-run-all (M5-08) so the arguments a take is listed
// with there mean exactly what they mean to tools/platter-run.
// Spec: docs/plans/2026-10-24-M5-truth.md, Tool changes (tools/platter-run-all).
import { runCore, timeline, glitches, parseExpected } from "./platter-run.mjs";
import { parseDeck } from "./deck.mjs";
import { faderExpected } from "./fader-sweeps.mjs";

// tools/platter-run's arguments (without --help) → { file, deck, expected, faderDelayMs, json } or { error: message }.
// file is null if none was given.
export function parseRunArgs(args) {
  let file = null, deck = 1, expected = null, faderDelayMs = null, json = false;
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("-") || a === "-") {
      if (a === "-") return { error: "reading stdin is not supported" };
      if (file !== null) return { error: `unexpected argument ${a}` };
      file = a;
      continue;
    }
    if (seen.has(a)) return { error: `${a} given twice` };
    seen.add(a);
    if (a === "--json") {
      json = true;
      continue;
    }
    const v = args[++i];
    if (v === undefined) return { error: `${a} needs a value` };
    if (a === "--deck") {
      deck = parseDeck(v);
      if (deck === null) return { error: `bad --deck ${v}` };
    } else if (a === "--expected") {
      const m = /^fader(?::(\d{1,4}))?$/.exec(v);
      if (m !== null) {
        faderDelayMs = m[1] === undefined ? 0 : Number(m[1]);
        if (faderDelayMs > 1000) return { error: `bad --expected ${v}` };
      } else {
        expected = parseExpected(v);
        if (expected === null) return { error: `bad --expected ${v}` };
      }
    } else return { error: `unknown option ${a}` };
  }
  return { file, deck, expected, faderDelayMs, json };
}

// records and parseRunArgs' options → { run, changes, glitches }: runCore's result, its timeline and the control
// flips that flip back within 20 ms, as tools/platter-run prints them.
export function platterRun(P, recs, { deck = 1, expected = null, faderDelayMs = null } = {}) {
  const exp = faderDelayMs !== null ? faderExpected(P, recs, { deck, delayMs: faderDelayMs }) : expected;
  const run = runCore(P, recs, { deck, expected: exp });
  const changes = timeline(run);
  return { run, changes, glitches: glitches(changes) };
}
