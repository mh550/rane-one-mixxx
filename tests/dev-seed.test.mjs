// tools/lib/dev-seed.mjs writes the files a fresh dev Mixxx needs so it starts without a modal dialog
// (plan "Dev profile seed"): the mixxx.cfg keys, a launcher-owned soundconfig.xml and the library database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyCfg, SOUNDCONFIG, seed } from "../tools/lib/dev-seed.mjs";

// mixxx.cfg as Mixxx writes it: `[Group]`, then `Key Value` lines, a blank line between groups.
const parse = (text) => {
  const out = {};
  let group = null;
  for (const line of text.split("\n")) {
    const m = /^\[(.*)\]$/.exec(line);
    if (m) { group = m[1]; out[group] ??= {}; continue; }
    if (!line.trim()) continue;
    const i = line.indexOf(" ");
    out[group][i < 0 ? line : line.slice(0, i)] = i < 0 ? "" : line.slice(i + 1);
  }
  return out;
};
const MAPPING = "/home/x/.var/app/org.mixxx.Mixxx/dev-profile/controllers/Rane-One.midi.xml";

test("applyCfg on an empty file sets the version, both dialog keys and the Midi Through binding", () => {
  const cfg = parse(applyCfg("", { version: "2.5.6", mapping: MAPPING }));
  assert.equal(cfg.Config.Version, "2.5.6");
  assert.equal(cfg.Config.show_menubar_hint, "0");
  assert.equal(cfg["Direct Rendering"].Warned, "yes");
  assert.equal(cfg.Controller["Midi_Through_Port-0"], "1");
  assert.equal(cfg.ControllerPreset["Midi_Through_Port-0"], MAPPING);
});

test("applyCfg replaces our keys in place and keeps every other line as Mixxx wrote it", () => {
  const before = "[Config]\nVersion 2.5.0\nScaleFactor 1.25\n\n[Master]\nnum_decks 4\n\n[Controller]\nMidi_Through_Port-0 0\n";
  const text = applyCfg(before, { version: "2.5.6", mapping: MAPPING });
  const cfg = parse(text);
  assert.equal(cfg.Config.Version, "2.5.6");
  assert.equal(cfg.Config.ScaleFactor, "1.25");
  assert.equal(cfg.Master.num_decks, "4");
  assert.equal(cfg.Controller["Midi_Through_Port-0"], "1");
  assert.equal(text.match(/^Version /gm).length, 1);
  assert.ok(text.indexOf("ScaleFactor") < text.indexOf("[Master]"), "groups keep their order");
});

test("applyCfg removes every Rane controller key, enabled or bound, whatever its case (night rule, D9)", () => {
  const before = "[Controller]\nRane_ONE_MIDI_1 1\nrane_one 1\n\n[ControllerPreset]\nRane_ONE_MIDI_1 /x/Rane-One.midi.xml\n";
  const cfg = parse(applyCfg(before, { version: "2.5.6", mapping: MAPPING }));
  assert.deepEqual(Object.keys(cfg.Controller), ["Midi_Through_Port-0"]);
  assert.deepEqual(Object.keys(cfg.ControllerPreset), ["Midi_Through_Port-0"]);
});

test("applyCfg without an installed mapping binds nothing and drops a stale Midi Through binding", () => {
  const before = "[Controller]\nMidi_Through_Port-0 1\n\n[ControllerPreset]\nMidi_Through_Port-0 /gone.xml\n";
  const cfg = parse(applyCfg(before, { version: "2.5.6", mapping: null }));
  assert.equal(cfg.Controller?.["Midi_Through_Port-0"], undefined);
  assert.equal(cfg.ControllerPreset?.["Midi_Through_Port-0"], undefined);
  assert.equal(cfg.Config.Version, "2.5.6");
});

test("applyCfg is idempotent", () => {
  const once = applyCfg("[Config]\nFoo bar\n", { version: "2.5.6", mapping: MAPPING });
  assert.equal(applyCfg(once, { version: "2.5.6", mapping: MAPPING }), once);
});

test("SOUNDCONFIG routes Main to the ALSA `pulse` device at 48 kHz and nothing else", () => {
  assert.match(SOUNDCONFIG, /<SoundManagerConfig api="ALSA" samplerate="48000"/);
  assert.match(SOUNDCONFIG, /<SoundDevice name="pulse" portAudioIndex="-1">/);
  assert.equal(SOUNDCONFIG.match(/<output /g).length, 1);
  assert.match(SOUNDCONFIG, /<output type="Master" index="0" channel="0" channel_count="2"\/>/);
  assert.doesNotMatch(SOUNDCONFIG, /<input /);
});

test("seed fills a missing profile: mixxx.cfg, soundconfig.xml, controllers/, music/ and the library row", () => {
  const profile = join(mkdtempSync(join(tmpdir(), "dev-seed-")), "dev-profile");
  seed(profile, "2.5.6");
  assert.equal(parse(readFileSync(join(profile, "mixxx.cfg"), "utf8")).Config.Version, "2.5.6");
  assert.equal(readFileSync(join(profile, "soundconfig.xml"), "utf8"), SOUNDCONFIG);
  assert.ok(existsSync(join(profile, "controllers")));
  assert.ok(existsSync(join(profile, "music")));
  const db = new DatabaseSync(join(profile, "mixxxdb.sqlite"), { readOnly: true });
  assert.deepEqual(db.prepare("SELECT directory FROM directories").all().map((r) => r.directory), [join(profile, "music")]);
  db.close();
  assert.deepEqual(readdirSync(profile).filter((n) => n.startsWith(".")), [], "no temp files left behind");
});

test("seed binds Midi Through only once the mapping is installed in controllers/", () => {
  const profile = join(mkdtempSync(join(tmpdir(), "dev-seed-")), "dev-profile");
  seed(profile, "2.5.6");
  assert.equal(parse(readFileSync(join(profile, "mixxx.cfg"), "utf8")).ControllerPreset, undefined);
  writeFileSync(join(profile, "controllers", "Rane-One.midi.xml"), "<MixxxControllerPreset/>\n");
  seed(profile, "2.5.6");
  assert.equal(parse(readFileSync(join(profile, "mixxx.cfg"), "utf8")).ControllerPreset["Midi_Through_Port-0"],
    join(profile, "controllers", "Rane-One.midi.xml"));
});

test("seed rewrites soundconfig.xml every time but leaves an existing database alone", () => {
  const profile = join(mkdtempSync(join(tmpdir(), "dev-seed-")), "dev-profile");
  mkdirSync(profile);
  writeFileSync(join(profile, "soundconfig.xml"), '<SoundManagerConfig api="JACK Audio Connection Kit"/>');
  writeFileSync(join(profile, "mixxxdb.sqlite"), "Mixxx's own database");
  seed(profile, "2.5.6");
  assert.equal(readFileSync(join(profile, "soundconfig.xml"), "utf8"), SOUNDCONFIG);
  assert.equal(readFileSync(join(profile, "mixxxdb.sqlite"), "utf8"), "Mixxx's own database");
});

// Review finding (M1-06): the version goes into mixxx.cfg verbatim, so only a bare x.y.z may pass.
test("applyCfg and the CLI refuse a version that is not exactly x.y.z", async () => {
  const { spawnSync } = await import("node:child_process");
  const cli = new URL("../tools/lib/dev-seed.mjs", import.meta.url).pathname;
  for (const version of ["2.5.6\n[Controller]\nRane_ONE_MIDI_1 1", "2.5.6 beta", "2.5", ""]) {
    assert.throws(() => applyCfg("", { version, mapping: null }), /version/, JSON.stringify(version));
    const dir = mkdtempSync(join(tmpdir(), "dev-seed-"));
    const r = spawnSync(process.execPath, [cli, dir, version], { encoding: "utf8" });
    assert.equal(r.status, 2, JSON.stringify(version));
    assert.deepEqual(readdirSync(dir), []);
  }
});
