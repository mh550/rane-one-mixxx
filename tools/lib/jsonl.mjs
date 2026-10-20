// The M2 capture line format: one JSON object per line with exactly t_us, bytes, type, ch, d1, d2, value.
// This module is its only implementation; capture, capture-convert, replay and census all go through it.
// Spec: docs/plans/2026-10-19-M2-capture-replay.md, section "JSONL format".
import { openSync, writeSync, closeSync, readFileSync } from "node:fs";
import { createParser } from "./midi-parse.mjs";

const KEYS = ["t_us", "bytes", "type", "ch", "d1", "d2", "value"];
const CHANNEL_TYPE = { 0x80: "off", 0x90: "on", 0xa0: "pat", 0xb0: "cc", 0xc0: "pc", 0xd0: "cp", 0xe0: "pb" };
const SYSTEM_TYPE = {
  0xf0: "sysex", 0xf1: "mtc", 0xf2: "spp", 0xf3: "song", 0xf6: "tune",
  0xf8: "clock", 0xfa: "start", 0xfb: "continue", 0xfc: "stop", 0xfe: "sense", 0xff: "reset",
};

const hex = (bytes) => Buffer.from(bytes).toString("hex").toUpperCase();

// Parser message {status, data, truncated?} → record with the seven keys in order.
export function toRecord(msg, t_us) {
  const { status, data } = msg;
  if (status === 0xf0) {
    const bytes = hex([0xf0, ...data, ...(msg.truncated ? [] : [0xf7])]);
    return { t_us, bytes, type: "sysex", ch: null, d1: null, d2: null, value: null };
  }
  const type = status < 0xf0 ? CHANNEL_TYPE[status & 0xf0] : SYSTEM_TYPE[status];
  const d1 = data.length > 0 ? data[0] : null;
  const d2 = data.length > 1 ? data[1] : null;
  let value = null;
  if (type === "pb" || type === "spp") value = d1 | (d2 << 7);
  else if (d2 !== null) value = d2;
  else if (d1 !== null) value = d1;
  return { t_us, bytes: hex([status, ...data]), type, ch: status < 0xf0 ? (status & 0x0f) + 1 : null, d1, d2, value };
}

export function formatLine(rec) {
  return JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, rec[k]]))) + "\n";
}

// The record `bytes` encodes, or a reason it encodes no single message.
function derive(bytes, t_us) {
  const raw = Buffer.from(bytes, "hex");
  if (raw[0] === 0xf0 && raw[raw.length - 1] !== 0xf7) {
    // A truncated SysEx: the parser holds it open, so build it here; its payload must be all data bytes.
    const data = [...raw.subarray(1)];
    if (data.some((b) => b >= 0x80)) return "a status byte inside a truncated SysEx";
    return toRecord({ status: 0xf0, data, truncated: true }, t_us);
  }
  const msgs = createParser().feed(raw);
  if (msgs.length !== 1) return `${msgs.length} messages, not 1`;
  const rec = toRecord(msgs[0], t_us);
  if (rec.bytes !== bytes) return `not one complete message (it parses as ${rec.bytes})`;
  return rec;
}

// Line (with or without its \n) → record; throws Error("<where>: …") on any violation of the format.
export function parseLine(line, where) {
  const fail = (what) => {
    throw new Error(`${where}: ${what}`);
  };
  const text = line.endsWith("\n") ? line.slice(0, -1) : line;
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    fail("not JSON");
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) fail("not a JSON object");
  const keys = Object.keys(obj);
  if (keys.join() !== KEYS.join()) fail(`keys must be exactly ${KEYS.join(", ")} in that order (got ${keys.join(", ")})`);
  const { t_us, bytes } = obj;
  if (!Number.isSafeInteger(t_us) || t_us < 0) fail(`t_us must be an integer ≥ 0 (got ${JSON.stringify(t_us)})`);
  if (typeof bytes !== "string" || !/^(?:[0-9A-F]{2})+$/.test(bytes)) fail(`bytes must be uppercase hex pairs (got ${JSON.stringify(bytes)})`);
  const rec = derive(bytes, t_us);
  if (typeof rec === "string") fail(`bytes ${bytes}: ${rec}`);
  for (const k of KEYS) {
    if (obj[k] !== rec[k]) fail(`${k} is ${JSON.stringify(obj[k])} but bytes ${bytes} give ${JSON.stringify(rec[k])}`);
  }
  // Only the canonical spelling: no duplicate keys, whitespace, 1.0/1e3/-0 or a trailing \r.
  if (formatLine(rec) !== text + "\n") fail("not in canonical form (as formatLine writes it)");
  return rec;
}

// → records; errors name "path:line". t_us must not go backwards.
export function readJsonl(path) {
  const text = readFileSync(path, "utf8");
  if (text === "") return [];
  const lines = text.split("\n");
  const out = [];
  let last = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const where = `${path}:${i + 1}`;
    if (lines[i] === "") throw new Error(`${where}: blank line`);
    const rec = parseLine(lines[i], where);
    if (rec.t_us < last) throw new Error(`${where}: t_us ${rec.t_us} goes backwards (after ${last})`);
    last = rec.t_us;
    out.push(rec);
  }
  if (lines[lines.length - 1] !== "") throw new Error(`${path}:${lines.length}: last line has no newline`);
  return out;
}

// Opens `path` ("wx", or "w" with force). write(msgs, t_us) writes one line per parser message, one writeSync per
// call, so a kill loses nothing already written.
export function createJsonlWriter(path, { force = false } = {}) {
  const fd = openSync(path, force ? "w" : "wx");
  const writer = {
    count: 0,
    write(msgs, t_us) {
      if (msgs.length === 0) return;
      writeSync(fd, msgs.map((m) => formatLine(toRecord(m, t_us))).join(""));
      writer.count += msgs.length;
    },
    close() {
      closeSync(fd);
    },
  };
  return writer;
}
