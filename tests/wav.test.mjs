// tools/lib/wav.mjs reads and writes WAV files: test signals out (make-test-audio), recordings in (wow-flutter).
// Spec: docs/plans/2026-10-19-M3-measurement.md, section "WAV library".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FORMATS, encodeWav, decodeWav, writeWav, readWav } from "../tools/lib/wav.mjs";

// Every file the tests write goes under a temp dir, removed when the file's tests end.
const dirs = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "wav-"));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const BITS = { pcm16: 16, pcm24: 24, pcm32: 32, float32: 32 };

// -1 … +1 in 1001 steps, so both ends and 0 are in it, plus values between the PCM steps.
function ramp(n = 1001) {
  const a = new Float64Array(n);
  for (let i = 0; i < n; i++) a[i] = -1 + (2 * i) / (n - 1);
  return a;
}

const chunk = (id, body) => {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  const pad = body.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([head, body, pad]);
};
const riff = (...chunks) => {
  const body = Buffer.concat([Buffer.from("WAVE", "latin1"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
function fmtBody({ tag = 1, nch = 2, rate = 48000, bits = 16, byteRate, blockAlign, ext }) {
  const b = Buffer.alloc(ext ? 40 : 16);
  b.writeUInt16LE(tag, 0);
  b.writeUInt16LE(nch, 2);
  b.writeUInt32LE(rate, 4);
  b.writeUInt32LE(byteRate ?? rate * nch * (bits / 8), 8);
  b.writeUInt16LE(blockAlign ?? nch * (bits / 8), 12);
  b.writeUInt16LE(bits, 14);
  if (ext) {
    b.writeUInt16LE(22, 16); // cbSize
    b.writeUInt16LE(bits, 18); // valid bits
    b.writeUInt32LE(3, 20); // channel mask FL|FR
    Buffer.from([ext, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]).copy(b, 24);
  }
  return b;
}
// Two stereo 16-bit frames: (0.5, -0.5), (-1, 0.25).
const DATA16 = Buffer.alloc(8);
[16384, -16384, -32768, 8192].forEach((v, i) => DATA16.writeInt16LE(v, i * 2));

for (const format of FORMATS) {
  for (const nch of [1, 2]) {
    test(`${format} ${nch === 1 ? "mono" : "stereo"} at 48000 Hz round-trips through writeWav/readWav`, () => {
      const dir = tempDir();
      const a = ramp();
      const channels = nch === 1 ? [a] : [a, a.slice().reverse().map((x) => x * 0.5)];
      const file = join(dir, "x.wav");
      writeWav(file, { sampleRate: 48000, format, channels });
      assert.deepEqual(readdirSync(dir), ["x.wav"], "no temp file left behind");

      const buf = readFileSync(file);
      const bytes = BITS[format] / 8;
      assert.equal(buf.readUInt32LE(24), 48000, "sample rate in the header");
      assert.equal(buf.readUInt16LE(22), nch, "channels in the header");
      assert.equal(buf.readUInt32LE(28), 48000 * nch * bytes, "byte rate = rate · channels · bytes per sample");
      assert.equal(buf.readUInt16LE(32), nch * bytes, "block align = channels · bytes per sample");
      assert.equal(buf.readUInt16LE(34), BITS[format], "bits per sample");
      assert.equal(buf.readUInt32LE(4), buf.length - 8, "RIFF size");

      const w = readWav(file);
      assert.equal(w.sampleRate, 48000);
      assert.equal(w.format, format);
      assert.equal(w.frames, a.length);
      assert.equal(w.channelCount, nch);
      assert.equal(w.sizeFromEof, false);
      assert.equal(w.channels.length, nch);
      const lsb = format === "float32" ? 0 : 2 ** -(BITS[format] - 1);
      for (let c = 0; c < nch; c++) {
        assert.ok(w.channels[c] instanceof Float64Array);
        // Rounding, not truncation: within half an LSB, except +1, which is clamped (checked below).
        let worst = 0;
        for (let i = 0; i < a.length - (c === 0 ? 1 : 0); i++) {
          const want = format === "float32" ? Math.fround(channels[c][i]) : channels[c][i];
          worst = Math.max(worst, Math.abs(w.channels[c][i] - want));
        }
        assert.ok(worst <= lsb / 2 + 1e-15, `channel ${c}: worst error ${worst} > half an LSB ${lsb / 2}`);
      }
      assert.equal(w.channels[0][0], -1, "full-scale negative decodes to exactly -1");
      if (format !== "float32") assert.equal(w.channels[0][a.length - 1], 1 - lsb, "+1 is clamped to the largest code");
      assert.equal(w.channels[0][500], 0);
    });
  }
}

test("pcm32 round trip is exact to the code (no float32 loss above 2^24)", () => {
  const x = new Float64Array([(2 ** 30 + 1) / 2 ** 31, -(2 ** 31 - 3) / 2 ** 31]);
  const w = decodeWav(encodeWav({ sampleRate: 48000, format: "pcm32", channels: [x] }));
  assert.deepEqual([...w.channels[0]], [...x]);
});

test("float32 writes an 18-byte fmt chunk (tag 3, cbSize 0) and a fact chunk with the frame count", () => {
  const buf = encodeWav({ sampleRate: 48000, format: "float32", channels: [ramp(7), ramp(7)] });
  assert.equal(buf.toString("latin1", 12, 16), "fmt ");
  assert.equal(buf.readUInt32LE(16), 18);
  assert.equal(buf.readUInt16LE(20), 3);
  assert.equal(buf.readUInt16LE(36), 0, "cbSize");
  assert.equal(buf.toString("latin1", 38, 42), "fact");
  assert.equal(buf.readUInt32LE(42), 4);
  assert.equal(buf.readUInt32LE(46), 7);
  assert.equal(buf.toString("latin1", 50, 54), "data");
  assert.equal(buf.readUInt32LE(54), 7 * 2 * 4);
  assert.equal(buf.length, 58 + 56);
});

test("PCM writes a 16-byte fmt chunk with tag 1 and the data chunk right after it", () => {
  const buf = encodeWav({ sampleRate: 48000, format: "pcm16", channels: [ramp(4)] });
  assert.equal(buf.readUInt32LE(16), 16);
  assert.equal(buf.readUInt16LE(20), 1);
  assert.equal(buf.toString("latin1", 36, 40), "data");
  assert.equal(buf.readUInt32LE(40), 8);
  assert.equal(buf.length, 44 + 8);
});

test("an odd-sized data chunk gets the RIFF pad byte, and reads back", () => {
  const x = new Float64Array([0.5, -0.25, 0.125]);
  const buf = encodeWav({ sampleRate: 48000, format: "pcm24", channels: [x] });
  assert.equal(buf.readUInt32LE(40), 9, "data size excludes the pad");
  assert.equal(buf.length, 44 + 10);
  assert.equal(buf[buf.length - 1], 0);
  assert.equal(buf.readUInt32LE(4), buf.length - 8, "RIFF size includes the pad");
  assert.deepEqual([...decodeWav(buf).channels[0]], [...x]);
});

test("WAVE_FORMAT_EXTENSIBLE headers and unknown chunks (LIST, PEAK) are read, honouring the pad byte", () => {
  const list = chunk("LIST", Buffer.from("INFOISFT\x05\x00\x00\x00test\x00", "latin1")); // 21 bytes: padded
  const peak = chunk("PEAK", Buffer.alloc(16));
  const buf = riff(chunk("fmt ", fmtBody({ tag: 0xfffe, ext: 1 })), list, peak, chunk("data", DATA16));
  const w = decodeWav(buf);
  assert.equal(w.format, "pcm16");
  assert.deepEqual([...w.channels[0]], [0.5, -1]);
  assert.deepEqual([...w.channels[1]], [-0.5, 0.25]);

  const f = Buffer.alloc(8);
  f.writeFloatLE(0.25, 0);
  f.writeFloatLE(-0.75, 4);
  const wf = decodeWav(riff(chunk("fmt ", fmtBody({ tag: 0xfffe, bits: 32, nch: 1, ext: 3 })), chunk("data", f)));
  assert.equal(wf.format, "float32");
  assert.deepEqual([...wf.channels[0]], [0.25, -0.75]);
});

test("{ channel } decodes only that channel", () => {
  const buf = riff(chunk("fmt ", fmtBody({})), chunk("data", DATA16));
  const w = decodeWav(buf, { channel: 1 });
  assert.equal(w.channels.length, 1);
  assert.equal(w.channelCount, 2);
  assert.deepEqual([...w.channels[0]], [-0.5, 0.25]);
  assert.throws(() => decodeWav(buf, { channel: 2 }), /channel 2/);
  assert.throws(() => decodeWav(buf, { channel: -1 }), /channel -1/);
});

test("a streamed header (data size 0xFFFFFFFF or 0, or past EOF) is read to EOF in whole frames, sizeFromEof", () => {
  for (const size of [0xffffffff, 0, 1000]) {
    const data = chunk("data", DATA16);
    data.writeUInt32LE(size, 4);
    const buf = Buffer.concat([riff(chunk("fmt ", fmtBody({}))), data, Buffer.from([1, 2, 3])]); // 3 stray bytes
    buf.writeUInt32LE(size === 0 ? 0 : 0xffffffff, 4); // the RIFF size is just as wrong
    const w = decodeWav(buf);
    assert.equal(w.sizeFromEof, true, `size ${size}`);
    assert.equal(w.frames, 2, "the partial third frame is dropped");
    assert.deepEqual([...w.channels[0]], [0.5, -1]);
  }
});

test("an empty data chunk is 0 frames, not streamed; one followed by another chunk doesn't read that chunk as audio", () => {
  const empty = decodeWav(encodeWav({ sampleRate: 48000, format: "pcm32", channels: [new Float64Array(0)] }));
  assert.equal(empty.frames, 0);
  assert.equal(empty.sizeFromEof, false);
  const list = chunk("LIST", Buffer.from("INFOISFT\x00\x00\x00\x00", "latin1"));
  const w = decodeWav(riff(chunk("fmt ", fmtBody({})), chunk("data", Buffer.alloc(0)), list));
  assert.equal(w.frames, 0);
  assert.equal(w.sizeFromEof, false);
});

test("bad and truncated files are rejected with the byte offset in the message", () => {
  const good = riff(chunk("fmt ", fmtBody({})), chunk("data", DATA16));
  const cases = [
    [Buffer.from("RIFX"), /not a RIFF/],
    [Buffer.concat([Buffer.from("RIFF\0\0\0\0AVI "), good.subarray(12)]), /WAVE/],
    [good.subarray(0, 30), /fmt chunk at byte 12/], // cut inside fmt
    [good.subarray(0, 12), /no data chunk/],
    [riff(chunk("data", DATA16)), /data chunk at byte 12.*before fmt/],
    [riff(chunk("fmt ", fmtBody({ tag: 2 })), chunk("data", DATA16)), /fmt chunk at byte 12: format tag 2/],
    [riff(chunk("fmt ", fmtBody({ bits: 8 })), chunk("data", DATA16)), /8-bit/],
    [riff(chunk("fmt ", fmtBody({ tag: 3, bits: 64 })), chunk("data", Buffer.alloc(32))), /64-bit/],
    [riff(chunk("fmt ", fmtBody({ byteRate: 1234 })), chunk("data", DATA16)), /byte rate 1234/],
    [riff(chunk("fmt ", fmtBody({ blockAlign: 6 })), chunk("data", DATA16)), /block align 6/],
    [riff(chunk("fmt ", fmtBody({ nch: 0 })), chunk("data", DATA16)), /0 channels/],
    [riff(chunk("fmt ", fmtBody({ rate: 0 })), chunk("data", DATA16)), /sample rate 0/],
    [riff(chunk("fmt ", fmtBody({ tag: 0xfffe, ext: 2 })), chunk("data", DATA16)), /sub-format/],
    [riff(chunk("fmt ", fmtBody({})), chunk("data", DATA16.subarray(0, 6))), /data chunk at byte 36: 6 bytes is not a whole number of 4-byte frames/],
    [riff(chunk("fmt ", Buffer.alloc(14))), /fmt chunk at byte 12: 14 bytes/],
  ];
  for (const [buf, re] of cases) assert.throws(() => decodeWav(buf), (e) => /^wav: /.test(e.message) && re.test(e.message), String(re));
  // An unknown chunk that runs past EOF before any data is a truncated file, not a streamed one.
  const list = chunk("LIST", Buffer.alloc(4));
  list.writeUInt32LE(100, 4);
  assert.throws(() => decodeWav(riff(chunk("fmt ", fmtBody({})), list)), /LIST chunk at byte 36/);
});

test("encodeWav refuses bad input instead of writing a broken file", () => {
  const ok = { sampleRate: 48000, format: "pcm16", channels: [ramp(3)] };
  assert.throws(() => encodeWav({ ...ok, format: "pcm8" }), /format/);
  assert.throws(() => encodeWav({ ...ok, sampleRate: 0 }), /sample rate/);
  assert.throws(() => encodeWav({ ...ok, sampleRate: 44100.5 }), /sample rate/);
  assert.throws(() => encodeWav({ ...ok, channels: [] }), /channel/);
  assert.throws(() => encodeWav({ ...ok, channels: [ramp(3), ramp(4)] }), /equal length/);
  assert.throws(() => encodeWav({ ...ok, sampleRate: 2 ** 31, channels: [ramp(3), ramp(3)] }), /^Error: wav: .*byte rate/);
  assert.throws(() => encodeWav({ ...ok, format: "float32", channels: [new Float64Array([0, 1e39])] }), /sample 1/,
    "a value float32 can't hold would be written as Infinity");
  for (const bad of [NaN, Infinity, -Infinity]) {
    for (const format of FORMATS) {
      assert.throws(() => encodeWav({ ...ok, format, channels: [new Float64Array([0, bad])] }), /sample 1/);
    }
  }
});

test("PCM clamps values beyond ±1; float32 stores them as is", () => {
  const x = new Float64Array([1.5, -1.5]);
  assert.deepEqual([...decodeWav(encodeWav({ sampleRate: 48000, format: "pcm16", channels: [x] })).channels[0]],
    [32767 / 32768, -1]);
  assert.deepEqual([...decodeWav(encodeWav({ sampleRate: 48000, format: "float32", channels: [x] })).channels[0]],
    [1.5, -1.5]);
});

test("writeWav leaves an existing file alone when encoding fails", () => {
  const dir = tempDir();
  const file = join(dir, "keep.wav");
  writeFileSync(file, "old");
  assert.throws(() => writeWav(file, { sampleRate: 48000, format: "pcm16", channels: [new Float64Array([NaN])] }));
  assert.equal(readFileSync(file, "utf8"), "old");
  assert.deepEqual(readdirSync(dir), ["keep.wav"]);
});
