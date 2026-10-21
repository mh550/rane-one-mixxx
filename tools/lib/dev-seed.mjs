// Seeds the dev Mixxx profile so a fresh Mixxx 2.5 starts without a modal dialog (plan "Dev profile seed", D9).
//   node tools/lib/dev-seed.mjs <profile> <mixxx version>
// Run by tools/mixxx-dev before every launch, after its profile guard. Every file goes through a temp file plus
// rename in the profile, so a symlink in its place is replaced, never written through.
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const THROUGH = "Midi_Through_Port-0"; // sanitizeDeviceName("Midi Through Port-0"), controllermanager.cpp
const CONTROLLER_GROUPS = ["Controller", "ControllerPreset"];

// Launcher-owned: Main (Mixxx still calls it "Master") to the ALSA `pulse` device, which honours PULSE_SINK.
export const SOUNDCONFIG = `<!DOCTYPE SoundManagerConfig>
<SoundManagerConfig api="ALSA" samplerate="48000" latency="5" sync_buffers="2" force_network_clock="0" deck_count="4">
  <SoundDevice name="pulse" portAudioIndex="-1">
    <output type="Master" index="0" channel="0" channel_count="2"/>
  </SoundDevice>
</SoundManagerConfig>
`;

// Sets our keys in mixxx.cfg text, leaving every other line as Mixxx wrote it. `mapping` is the absolute path of
// the installed Rane-One.midi.xml, or null: then Midi Through is neither enabled nor bound. Any Controller or
// ControllerPreset key naming a Rane device is removed (D9: the real controller is never bound at night).
// Exactly x.y.z: the version goes into mixxx.cfg verbatim, where a newline would start new keys.
const VERSION = /^\d+\.\d+\.\d+$/;

export function applyCfg(text, { version, mapping }) {
  if (!VERSION.test(version ?? "")) throw new Error(`not a Mixxx version: ${JSON.stringify(version)}`);
  const want = {
    Config: { Version: version, show_menubar_hint: "0" },
    Controller: mapping ? { [THROUGH]: "1" } : {},
    ControllerPreset: mapping ? { [THROUGH]: mapping } : {},
    "Direct Rendering": { Warned: "yes" },
  };
  const drop = (group, key) =>
    CONTROLLER_GROUPS.includes(group) && (/rane/i.test(key) || (!mapping && key === THROUGH));

  const groups = [{ name: null, lines: [] }];
  for (const line of text.split("\n")) {
    const m = /^\[(.*)\]\s*$/.exec(line);
    if (m) groups.push({ name: m[1], lines: [] });
    else groups.at(-1).lines.push(line);
  }
  const done = new Set();
  for (const g of groups) {
    const keys = want[g.name] ?? {};
    g.lines = g.lines.flatMap((line) => {
      const key = line.split(" ", 1)[0];
      if (!line.trim()) return [];
      if (drop(g.name, key)) return [];
      if (Object.hasOwn(keys, key)) {
        if (done.has(`${g.name}\n${key}`)) return [];
        done.add(`${g.name}\n${key}`);
        return [`${key} ${keys[key]}`];
      }
      return [line];
    });
  }
  for (const [name, keys] of Object.entries(want)) {
    let g = groups.find((x) => x.name === name);
    const missing = Object.keys(keys).filter((k) => !done.has(`${name}\n${k}`));
    if (!missing.length) continue;
    if (!g) groups.push((g = { name, lines: [] }));
    for (const k of missing) g.lines.push(`${k} ${keys[k]}`);
  }
  return groups
    .filter((g) => g.name !== null || g.lines.length)
    .map((g) => [...(g.name === null ? [] : [`[${g.name}]`]), ...g.lines].join("\n"))
    .join("\n\n") + "\n";
}

function writeAtomic(profile, name, content) {
  const tmp = join(profile, `.${name}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, content, { mode: 0o644, flag: "wx" });
    renameSync(tmp, join(profile, name));
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function seed(profile, version) {
  for (const d of [profile, join(profile, "controllers"), join(profile, "music")]) mkdirSync(d, { recursive: true });
  const cfgPath = join(profile, "mixxx.cfg");
  const mapping = join(profile, "controllers", "Rane-One.midi.xml");
  const cfg = existsSync(cfgPath) ? readFileSync(cfgPath, "utf8") : "";
  writeAtomic(profile, "mixxx.cfg", applyCfg(cfg, { version, mapping: existsSync(mapping) ? mapping : null }));
  writeAtomic(profile, "soundconfig.xml", SOUNDCONFIG);
  // The library chooser shows while the DB table `directories` is empty (coreservices.cpp); Mixxx's own schema
  // migration creates it IF NOT EXISTS and keeps the row. An existing database is Mixxx's: never touched.
  const db = join(profile, "mixxxdb.sqlite");
  if (!existsSync(db)) {
    const tmp = join(profile, `.mixxxdb.sqlite.${process.pid}.tmp`);
    try {
      const sql = new DatabaseSync(tmp);
      sql.exec("CREATE TABLE directories (directory TEXT UNIQUE)");
      sql.prepare("INSERT INTO directories VALUES (?)").run(join(profile, "music"));
      sql.close();
      renameSync(tmp, db);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}

if (import.meta.main) {
  const [profile, version, ...rest] = process.argv.slice(2);
  if (!profile?.startsWith("/") || !VERSION.test(version ?? "") || rest.length) {
    console.error("usage: node tools/lib/dev-seed.mjs <absolute profile> <mixxx version>");
    process.exit(2);
  }
  seed(profile, version);
}
