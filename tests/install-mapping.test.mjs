// tools/install-mapping copies mapping/ into the dev profile's controllers/ (the Flatpak cannot see the
// worktree, so it copies, never symlinks) and refuses Michael's real Mixxx profile.
// Each test runs a copy of the tool in a temp repo layout (tools/ + mapping/) with HOME set to a temp dir,
// so a broken guard could never write into the real ~/.var/app/org.mixxx.Mixxx/.mixxx.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, copyFileSync, symlinkSync,
  lstatSync, statSync, chmodSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp.mjs";

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), "..", "tools");
const FILES = {
  "Rane-One.midi.xml": "<MixxxControllerPreset/>\n",
  "rane-one-platter.js": "var RaneOnePlatter = {};\n",
  "Rane-One-scripts.js": "var RaneOne = {};\n",
};

// The tool's own env, without anything the caller's shell may export (e.g. MIXXX_DEV_PROFILE).
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("MIXXX_DEV_")));

function setup({ files = FILES } = {}) {
  const dir = tempDir("install-mapping-");
  const repo = join(dir, "repo"), home = join(dir, "home");
  mkdirSync(join(repo, "tools", "lib"), { recursive: true });
  mkdirSync(join(repo, "mapping"));
  mkdirSync(home);
  copyFileSync(join(TOOLS, "install-mapping"), join(repo, "tools", "install-mapping"));
  chmodSync(join(repo, "tools", "install-mapping"), 0o755);
  copyFileSync(join(TOOLS, "lib", "profile.sh"), join(repo, "tools", "lib", "profile.sh"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(repo, "mapping", name), body);
  const real = join(home, ".var/app/org.mixxx.Mixxx/.mixxx");
  mkdirSync(real, { recursive: true });
  const run = (profile, ...args) => spawnSync(join(repo, "tools", "install-mapping"), args, {
    encoding: "utf8",
    env: { ...BASE_ENV, HOME: home, ...(profile === undefined ? {} : { MIXXX_DEV_PROFILE: profile }) },
  });
  return { dir, repo, home, real, run };
}

test("copies every file from mapping/ into <profile>/controllers/, creating it", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  const r = t.run(profile);
  assert.equal(r.status, 0, r.stderr);
  const dest = join(profile, "controllers");
  assert.deepEqual(readdirSync(dest).sort(), Object.keys(FILES).sort());
  for (const [name, body] of Object.entries(FILES)) {
    assert.equal(readFileSync(join(dest, name), "utf8"), body);
    assert.equal(lstatSync(join(dest, name)).isSymbolicLink(), false);
  }
});

test("overwrites a stale copy and replaces a stale symlink with a real file", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  const dest = join(profile, "controllers");
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "Rane-One-scripts.js"), "// stale\n");
  writeFileSync(join(t.dir, "elsewhere.js"), "// elsewhere\n");
  symlinkSync(join(t.dir, "elsewhere.js"), join(dest, "rane-one-platter.js"));
  const r = t.run(profile);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(dest, "Rane-One-scripts.js"), "utf8"), FILES["Rane-One-scripts.js"]);
  assert.equal(lstatSync(join(dest, "rane-one-platter.js")).isSymbolicLink(), false);
  assert.equal(readFileSync(join(dest, "rane-one-platter.js"), "utf8"), FILES["rane-one-platter.js"]);
  assert.equal(readFileSync(join(t.dir, "elsewhere.js"), "utf8"), "// elsewhere\n");
});

test("replaces each file by rename (new inode), never by rewriting it in place", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  const dest = join(profile, "controllers");
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "Rane-One-scripts.js"), "// stale\n");
  const before = statSync(join(dest, "Rane-One-scripts.js")).ino;
  assert.equal(t.run(profile).status, 0);
  assert.notEqual(statSync(join(dest, "Rane-One-scripts.js")).ino, before);
  assert.equal(statSync(join(dest, "Rane-One-scripts.js")).mode & 0o777, 0o644);
});

test("refuses (exit 3) a controllers/ that is a symlink into the real profile", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  mkdirSync(join(t.real, "controllers"));
  mkdirSync(profile);
  symlinkSync(join(t.real, "controllers"), join(profile, "controllers"));
  const r = t.run(profile);
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(readdirSync(join(t.real, "controllers")), []);
});

test("refuses (exit 3) an ancestor of the real profile when .mixxx itself is a symlink", () => {
  const t = setup();
  const parent = join(t.home, ".var/app/org.mixxx.Mixxx");
  const moved = join(t.dir, "elsewhere-mixxx");
  mkdirSync(moved);
  spawnSync("rmdir", [t.real]);
  symlinkSync(moved, t.real);
  const r = t.run(parent);
  assert.equal(r.status, 3, r.stderr);
  assert.equal(existsSync(join(parent, "controllers")), false);
});

test("leaves no temp files behind and keeps unrelated files in controllers/", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  const dest = join(profile, "controllers");
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "Other.midi.xml"), "<other/>\n");
  assert.equal(t.run(profile).status, 0);
  assert.deepEqual(readdirSync(dest).sort(), [...Object.keys(FILES), "Other.midi.xml"].sort());
});

test("defaults to ~/.var/app/org.mixxx.Mixxx/dev-profile", () => {
  const t = setup();
  const r = t.run(undefined);
  assert.equal(r.status, 0, r.stderr);
  const dest = join(t.home, ".var/app/org.mixxx.Mixxx/dev-profile/controllers");
  assert.deepEqual(readdirSync(dest).sort(), Object.keys(FILES).sort());
});

for (const [what, rel] of [
  ["the real profile itself", ".var/app/org.mixxx.Mixxx/.mixxx"],
  ["a directory inside it", ".var/app/org.mixxx.Mixxx/.mixxx/dev"],
  ["a path that only lexically leaves it", ".var/app/org.mixxx.Mixxx/.mixxx/a/../b"],
  ["an ancestor of it", ".var/app/org.mixxx.Mixxx"],
]) {
  test(`refuses (exit 3) ${what}`, () => {
    const t = setup();
    const r = t.run(join(t.home, rel));
    assert.equal(r.status, 3, r.stderr);
    assert.deepEqual(readdirSync(t.real), []);
    assert.equal(existsSync(join(t.home, ".var/app/org.mixxx.Mixxx/controllers")), false);
  });
}

test("refuses (exit 3) a symlink that resolves inside the real profile", () => {
  const t = setup();
  const link = join(t.dir, "sneaky");
  symlinkSync(t.real, link);
  const r = t.run(join(link, "dev"));
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(readdirSync(t.real), []);
});

test("fails (exit 1) when mapping/ is empty, installing nothing", () => {
  const t = setup({ files: {} });
  const profile = join(t.dir, "profile");
  const r = t.run(profile);
  assert.equal(r.status, 1);
  assert.equal(existsSync(join(profile, "controllers")), false);
});

test("usage: any argument but one --debug exits 2", () => {
  const t = setup();
  const profile = join(t.dir, "profile");
  for (const args of [["now"], ["--debug", "now"], ["--debug", "--debug"], ["--debu"]]) {
    assert.equal(t.run(profile, ...args).status, 2, args.join(" "));
  }
  assert.equal(existsSync(profile), false);
});

// --debug (M6 plan, Script structure): the dev profile's copy of Rane-One-scripts.js gets RaneOne.DEBUG = true; the
// worktree's file is left as it is.
const DEBUG_SCRIPT = "var RaneOne = {};\n\n// When true, logs.\nRaneOne.DEBUG = false;\nRaneOne.x = 1;\n";

test("--debug installs everything with the one RaneOne.DEBUG = false; line turned true in the copy only", () => {
  const t = setup({ files: { ...FILES, "Rane-One-scripts.js": DEBUG_SCRIPT } });
  const profile = join(t.dir, "profile");
  const r = t.run(profile, "--debug");
  assert.equal(r.status, 0, r.stderr);
  const dest = join(profile, "controllers");
  assert.deepEqual(readdirSync(dest).sort(), Object.keys(FILES).sort());
  assert.equal(readFileSync(join(dest, "Rane-One-scripts.js"), "utf8"), DEBUG_SCRIPT.replace("RaneOne.DEBUG = false;", "RaneOne.DEBUG = true;"));
  assert.equal(readFileSync(join(t.repo, "mapping", "Rane-One-scripts.js"), "utf8"), DEBUG_SCRIPT);
  assert.equal(readFileSync(join(dest, "rane-one-platter.js"), "utf8"), FILES["rane-one-platter.js"]);
  // A plain install afterwards puts the flag back to false.
  assert.equal(t.run(profile).status, 0);
  assert.equal(readFileSync(join(dest, "Rane-One-scripts.js"), "utf8"), DEBUG_SCRIPT);
});

for (const [what, body] of [
  ["no RaneOne.DEBUG = false; line", "var RaneOne = {};\n"],
  ["two of them", DEBUG_SCRIPT + "RaneOne.DEBUG = false;\n"],
  ["one that isn't the whole line", "var RaneOne = {}; RaneOne.DEBUG = false;\n"],
]) {
  test(`--debug refuses (exit 4) a script with ${what}, installing nothing`, () => {
    const t = setup({ files: { ...FILES, "Rane-One-scripts.js": body } });
    const profile = join(t.dir, "profile");
    const r = t.run(profile, "--debug");
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /RaneOne\.DEBUG = false;/);
    assert.equal(existsSync(join(profile, "controllers")), false);
  });
}

test("--debug refuses (exit 4) when mapping/ has no Rane-One-scripts.js", () => {
  const { "Rane-One-scripts.js": _, ...rest } = FILES;
  const t = setup({ files: rest });
  const profile = join(t.dir, "profile");
  assert.equal(t.run(profile, "--debug").status, 4);
  assert.equal(existsSync(join(profile, "controllers")), false);
});
