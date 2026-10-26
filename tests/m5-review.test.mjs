// M5-10: the milestone review's Important findings (.harness/runs/rane-one-mixxx-2026-10-24/reviews/M5-findings.md),
// each pinned on the captures and on the documents that cite them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonl } from "../tools/lib/jsonl.mjs";
import { loadPlatter } from "./helpers/load-platter.mjs";
import { ROOT } from "./helpers/synth.mjs";
import { platterWindows } from "../tools/lib/platter-windows.mjs";
import { TAKES } from "../tools/lib/platter-run-all.mjs";
import { parseRunArgs, platterRun } from "../tools/lib/platter-run-cli.mjs";

const P = loadPlatter();
const CENSUS = join(ROOT, "captures", "2026-10-23-census");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const core = read("mapping/rane-one-platter.js");
const spec = read("docs/spec.md");
// The header's entry for one DEFAULTS key: its line and the indented lines that continue it.
const headerEntry = (key) => {
  const m = core.match(new RegExp(`^//   ${key} [^\\n]*(\\n//\\s{20,}[^\\n]*)*`, "m"));
  return m ? m[0].replace(/\n\/\/\s+/g, " ") : "";
};
const specItem = (label) => {
  const m = spec.match(new RegExp(`^  - \\*\\*${label}[^\\n]*(\\n {4}[^\\n]*)*`, "m"));
  return m ? m[0] : "";
};

// I1: in every census platter take the record is grabbed with the motor already running (T7 then T10); none goes
// stopped → held (T5a, held through Play), so HELD_START_MS's T5a/T6 path has no capture.
test("I1: no census take goes stopped -> held, and HELD_START_MS and spec answer 6 say T5a is UNVERIFIED", () => {
  const transitions = {};
  for (const { file, args } of TAKES) {
    const { run } = platterRun(P, readJsonl(join(CENSUS, file)), parseRunArgs(args));
    for (const [k, v] of Object.entries(run.stateStats.transitions)) transitions[k] = (transitions[k] ?? 0) + v;
  }
  assert.equal(transitions["stopped>held"], undefined);
  assert.ok(transitions["motor_at_speed>scratching"] > 0 && transitions["scratching>held"] > 0);
  assert.match(headerEntry("HELD_START_MS"), /T5a[^.]*UNVERIFIED[^.]*round 2 step \d/);
  assert.match(specItem("6 Glitches"), /T5a[^.]*UNVERIFIED/);
});

// I2: the state machine compares r/e - 1 with e = 1 (D27, no motor trim), so HANDBACK_TOL's band is around 1.0, not
// around the take's mean speed (0.99820 on 21).
test("I2: take 21 has 45 of 1,180 50 ms windows more than 1 % off 1.0, and the header cites that", () => {
  const w = platterWindows(P, readJsonl(join(CENSUS, "21-motor-d2-33.jsonl")),
    { deck: 2, windowMs: 50, fromUs: 4e6, toUs: 63e6 });
  const ratios = w.windows.map((x) => x.deviceRatio).filter((r) => r !== null);
  assert.equal(ratios.length, 1180);
  assert.equal(ratios.filter((r) => Math.abs(r - 1) > 0.01).length, 45);
  assert.match(headerEntry("HANDBACK_TOL"), /45 of deck 2's 1,180[^.]*1 % (off|from) 1\.0/);
});

// I3: take 25 toggled Shift+Slip with both motors stopped, so what the mode does rests on Michael's account.
test("I3: spec answer A3 marks what Shift+Slip's mode does UNVERIFIED by capture", () => {
  assert.match(specItem("A3 Shift\\+Slip"), /motor-off mode[^.]*UNVERIFIED/);
});
