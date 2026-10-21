// Writes `buf` to a temp file in the same directory, then renames it over `path`, so a failure leaves the old file
// (and no temp file). Shared by wav.mjs and smf.mjs.
import { writeFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export function writeFileAtomic(path, buf) {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, buf, { flag: "wx" });
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}
