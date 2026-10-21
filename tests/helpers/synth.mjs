// Generates the synthetic platter fixtures (tests/fixtures/motion/<name>.json) into a temp dir through
// tools/synth-platter, so every test that needs labelled platter data shares one setup step and nothing generated
// is committed (M4-04 step 3). Spec: docs/plans/2026-10-19-M4-platter-core.md, synth-platter.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const SYNTH = join(ROOT, "tools", "synth-platter");
export const MOTION_DIR = join(ROOT, "tests", "fixtures", "motion");
export const MOTION_NAMES = ["constant33", "constant45", "step", "scratch", "backspin", "slow", "drop-and-burst"];

export const motionPath = (name) => join(MOTION_DIR, `${name}.json`);
export const readMotion = (name) => JSON.parse(readFileSync(motionPath(name), "utf8"));

// A temp dir and a generate(name or script object, extraArgs) → path of the JSONL; cleanup() removes the dir.
export function synthDir(prefix = "synth-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  let n = 0;
  return {
    dir,
    generate(script, extraArgs = []) {
      let scriptPath = script;
      if (typeof script === "string" && !script.endsWith(".json")) scriptPath = motionPath(script);
      if (typeof script === "object") {
        scriptPath = join(dir, `script-${++n}.json`);
        writeFileSync(scriptPath, JSON.stringify(script));
      }
      const out = join(dir, `out-${++n}.jsonl`);
      const r = spawnSync(SYNTH, ["--script", scriptPath, "--out", out, ...extraArgs], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(`synth-platter ${scriptPath} exited ${r.status}: ${r.stderr}`);
      return out;
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
