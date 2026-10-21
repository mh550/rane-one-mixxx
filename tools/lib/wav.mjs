// WAV files: test signals out (tools/make-test-audio), recordings in (M3's wow-flutter and record-output).
// Samples are numbers in [-1, 1], one array per channel (never interleaved). Decoded channels are Float64Array,
// which holds every format exactly (float32 can't hold a 32-bit PCM sample).
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "WAV library".
import { readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { dirname, basename, join } from "node:path";

export const FORMATS = ["pcm16", "pcm24", "pcm32", "float32"];
const BYTES = { pcm16: 2, pcm24: 3, pcm32: 4, float32: 4 };
const TAG_PCM = 1;
const TAG_FLOAT = 3;
const TAG_EXTENSIBLE = 0xfffe;
// KSDATAFORMAT_SUBTYPE_PCM / _IEEE_FLOAT after their first two bytes (the format tag).
const SUBFORMAT_TAIL = Buffer.from([0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]);

const fail = (msg) => {
  throw new Error(`wav: ${msg}`);
};

// → Buffer holding a whole WAV file: RIFF/WAVE, fmt (16 bytes, tag 1; 18 bytes, tag 3 for float32), fact (float32
// only: the frame count), data, and the pad byte if the data size is odd.
export function encodeWav({ sampleRate, format, channels }) {
  if (!FORMATS.includes(format)) fail(`format ${format}: not one of ${FORMATS.join(", ")}`);
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 0xffffffff) fail(`sample rate ${sampleRate}: not a positive integer`);
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 0xffff) fail("channels: need 1 to 65535 channel arrays");
  const frames = channels[0].length;
  if (channels.some((c) => c.length !== frames)) fail("channels: all channels must have equal length");
  const nch = channels.length;
  const bytes = BYTES[format];
  const blockAlign = nch * bytes;
  if (sampleRate * blockAlign > 0xffffffff) fail(`sample rate ${sampleRate}: byte rate ${sampleRate * blockAlign} does not fit a WAV header`);
  const dataSize = frames * blockAlign;
  const isFloat = format === "float32";
  const fmtSize = isFloat ? 18 : 16;
  const headerSize = 12 + 8 + fmtSize + (isFloat ? 12 : 0) + 8;
  const pad = dataSize & 1;
  if (headerSize + dataSize + pad - 8 > 0xffffffff) fail(`${frames} frames of ${blockAlign} bytes: too long for a WAV file`);

  const buf = Buffer.alloc(headerSize + dataSize + pad);
  let o = 0;
  const id = (s) => {
    buf.write(s, o, "latin1");
    o += 4;
  };
  id("RIFF");
  buf.writeUInt32LE(buf.length - 8, o);
  o += 4;
  id("WAVE");
  id("fmt ");
  buf.writeUInt32LE(fmtSize, o);
  buf.writeUInt16LE(isFloat ? TAG_FLOAT : TAG_PCM, o + 4);
  buf.writeUInt16LE(nch, o + 6);
  buf.writeUInt32LE(sampleRate, o + 8);
  buf.writeUInt32LE(sampleRate * blockAlign, o + 12);
  buf.writeUInt16LE(blockAlign, o + 16);
  buf.writeUInt16LE(bytes * 8, o + 18);
  o += 4 + fmtSize; // an 18-byte fmt ends with cbSize 0, already zero
  if (isFloat) {
    id("fact");
    buf.writeUInt32LE(4, o);
    buf.writeUInt32LE(frames, o + 4);
    o += 8;
  }
  id("data");
  buf.writeUInt32LE(dataSize, o);
  o += 4;

  const full = 2 ** (bytes * 8 - 1);
  for (let c = 0; c < nch; c++) {
    const ch = channels[c];
    let p = o + c * bytes;
    for (let i = 0; i < frames; i++, p += blockAlign) {
      const x = ch[i];
      if (!Number.isFinite(isFloat ? Math.fround(x) : x)) fail(`channel ${c} sample ${i}: ${x} is not a finite ${isFloat ? "float32" : "number"}`);
      if (isFloat) {
        buf.writeFloatLE(x, p);
        continue;
      }
      const v = Math.min(full - 1, Math.max(-full, Math.round(x * full)));
      if (bytes === 2) buf.writeInt16LE(v, p);
      else if (bytes === 3) buf.writeIntLE(v, p, 3);
      else buf.writeInt32LE(v, p);
    }
  }
  return buf;
}

// → { sampleRate, format, channels, frames, channelCount, sizeFromEof }. `channel` (0-based) decodes that channel
// only; channelCount is always the file's. A streamed header (a recorder stopped before it rewrote it) is read to
// EOF in whole frames and sets sizeFromEof: a data size of 0xFFFFFFFF or one past the end of the file, or a size
// of 0 with bytes after it that the RIFF size doesn't cover (that size is 0, 0xFFFFFFFF or ends before them).
export function decodeWav(buffer, { channel } = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 12 || buf.toString("latin1", 0, 4) !== "RIFF") fail("byte 0: not a RIFF file");
  if (buf.toString("latin1", 8, 12) !== "WAVE") fail("byte 8: RIFF form is not WAVE");

  let fmt = null;
  let o = 12;
  for (;;) {
    if (o + 8 > buf.length) fail(`byte ${o}: no data chunk`);
    const cid = buf.toString("latin1", o, o + 4);
    const size = buf.readUInt32LE(o + 4);
    const body = o + 8;
    const where = `${cid.trimEnd()} chunk at byte ${o}`;
    if (cid === "data") {
      if (!fmt) fail(`${where}: comes before fmt`);
      const { blockAlign } = fmt;
      const riffSize = buf.readUInt32LE(4);
      const streamed = size === 0xffffffff || body + size > buf.length ||
        (size === 0 && buf.length > body && (riffSize === 0 || riffSize === 0xffffffff || riffSize + 8 <= body));
      if (!streamed && size % blockAlign) fail(`${where}: ${size} bytes is not a whole number of ${blockAlign}-byte frames`);
      const frames = Math.floor((streamed ? buf.length - body : size) / blockAlign);
      return { ...decodeData(buf, body, frames, fmt, channel), sizeFromEof: streamed };
    }
    if (body + size > buf.length) fail(`${where}: ${size} bytes run past the end of the file (${buf.length} bytes)`);
    if (cid === "fmt ") fmt = parseFmt(buf, body, size, where);
    o = body + size + (size & 1);
  }
}

function parseFmt(buf, p, size, where) {
  if (size < 16) fail(`${where}: ${size} bytes, need at least 16`);
  let tag = buf.readUInt16LE(p);
  const nch = buf.readUInt16LE(p + 2);
  const sampleRate = buf.readUInt32LE(p + 4);
  const byteRate = buf.readUInt32LE(p + 8);
  const blockAlign = buf.readUInt16LE(p + 12);
  const bits = buf.readUInt16LE(p + 14);
  if (tag === TAG_EXTENSIBLE) {
    if (size < 40) fail(`${where}: extensible format needs 40 bytes, has ${size}`);
    const sub = buf.readUInt16LE(p + 24);
    if (![TAG_PCM, TAG_FLOAT].includes(sub) || !buf.subarray(p + 26, p + 40).equals(SUBFORMAT_TAIL)) {
      fail(`${where}: extensible sub-format ${buf.toString("hex", p + 24, p + 40)} is neither PCM nor IEEE float`);
    }
    tag = sub;
  }
  let format;
  if (tag === TAG_PCM) {
    format = { 16: "pcm16", 24: "pcm24", 32: "pcm32" }[bits];
    if (!format) fail(`${where}: ${bits}-bit PCM is not supported (16, 24 or 32)`);
  } else if (tag === TAG_FLOAT) {
    if (bits !== 32) fail(`${where}: ${bits}-bit float is not supported (32)`);
    format = "float32";
  } else fail(`${where}: format tag ${tag} is not supported (1 PCM, 3 float, 0xFFFE extensible)`);
  if (nch < 1) fail(`${where}: 0 channels`);
  if (sampleRate < 1) fail(`${where}: sample rate 0`);
  const wantAlign = nch * BYTES[format];
  if (blockAlign !== wantAlign) fail(`${where}: block align ${blockAlign}, expected ${wantAlign} (${nch} ch × ${BYTES[format]} bytes)`);
  if (byteRate !== sampleRate * wantAlign) fail(`${where}: byte rate ${byteRate}, expected ${sampleRate * wantAlign} (rate × block align)`);
  return { format, nch, sampleRate, blockAlign };
}

function decodeData(buf, start, frames, { format, nch, sampleRate, blockAlign }, channel) {
  let wanted = [...Array(nch).keys()];
  if (channel !== undefined) {
    if (!Number.isInteger(channel) || channel < 0 || channel >= nch) fail(`channel ${channel}: the file has ${nch} (0-based)`);
    wanted = [channel];
  }
  const bytes = BYTES[format];
  const scale = 2 ** -(bytes * 8 - 1);
  const channels = wanted.map((c) => {
    const out = new Float64Array(frames);
    let p = start + c * bytes;
    for (let i = 0; i < frames; i++, p += blockAlign) {
      if (format === "float32") out[i] = buf.readFloatLE(p);
      else if (bytes === 2) out[i] = buf.readInt16LE(p) * scale;
      else if (bytes === 3) out[i] = buf.readIntLE(p, 3) * scale;
      else out[i] = buf.readInt32LE(p) * scale;
    }
    return out;
  });
  return { sampleRate, format, channels, frames, channelCount: nch };
}

// Writes to a temp file in the same directory, then renames it over `path`, so a failure leaves the old file.
export function writeWav(path, opts) {
  const buf = encodeWav(opts);
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, buf, { flag: "wx" });
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function readWav(path, opts) {
  return decodeWav(readFileSync(path), opts);
}
