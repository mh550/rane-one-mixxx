// Pure MIDI 1.0 byte-stream parser shared by capture, replay, census and the tests. No I/O.
// Spec: docs/plans/2026-10-19-M1-dev-loop.md, section "MIDI parser".

const SYSEX_MAX = 65536;

// Data-byte count per channel-message kind (status & 0xF0).
export const CHANNEL_LEN = { 0x80: 2, 0x90: 2, 0xa0: 2, 0xb0: 2, 0xc0: 1, 0xd0: 1, 0xe0: 2 };
// Short type names: per channel-message kind (status & 0xF0), and per system status. The M2 JSONL `type` uses them.
export const CHANNEL_TYPE = { 0x80: "off", 0x90: "on", 0xa0: "pat", 0xb0: "cc", 0xc0: "pc", 0xd0: "cp", 0xe0: "pb" };
export const SYSTEM_TYPE = {
  0xf0: "sysex", 0xf1: "mtc", 0xf2: "spp", 0xf3: "song", 0xf6: "tune",
  0xf8: "clock", 0xfa: "start", 0xfb: "continue", 0xfc: "stop", 0xfe: "sense", 0xff: "reset",
};

// Bytes → uppercase hex, no spaces ("B0065C").
export const hexBytes = (bytes) => Buffer.from(bytes).toString("hex").toUpperCase();
// Data-byte count for system common; 0xF4, 0xF5 (undefined) and a stray 0xF7 are absent and get dropped.
const COMMON_LEN = { 0xf1: 1, 0xf2: 2, 0xf3: 1, 0xf6: 0 };

export function createParser() {
  let running = 0; // last channel status, 0 = none
  let status = 0; // status of the message being collected, 0 = none
  let need = 0; // data bytes the current message takes
  let data = [];
  let pending = 0; // bytes buffered for the current message (its status byte too, unless running status)
  let sysex = null; // payload array while inside F0 … F7
  // `dropped` counts input bytes (or invalid elements) that ended up in no emitted message.
  const stats = { messages: 0, dropped: 0 };

  const abandon = () => {
    stats.dropped += pending;
    status = need = pending = 0;
    data = [];
  };

  function feed(bytes) {
    const out = [];
    const emit = (msg) => {
      out.push(msg);
      stats.messages++;
    };
    const endSysex = (truncated) => {
      emit(truncated ? { status: 0xf0, data: sysex, truncated: true } : { status: 0xf0, data: sysex });
      sysex = null;
    };

    try {
      if (bytes != null && typeof bytes[Symbol.iterator] === "function") for (const b of bytes) step(b);
    } catch {
      // Never throw: a hostile iterable ends the feed; what was parsed so far is returned.
    }
    return out;

    function step(b) {
      if (!Number.isInteger(b) || b < 0 || b > 0xff) {
        // Not a byte: breaks whatever was in progress, so its neighbours never join into a fake message.
        stats.dropped++;
        abandon();
        if (sysex) endSysex(true);
        return;
      }
      if (b >= 0xf8) {
        // Real-time: emitted at once, leaves everything around it untouched.
        emit({ status: b, data: [] });
        return;
      }
      if (sysex) {
        if (b < 0x80) {
          if (sysex.length < SYSEX_MAX) sysex.push(b);
          else {
            endSysex(true);
            stats.dropped++; // the rest of this SysEx has no status to belong to
          }
          return;
        }
        if (b === 0xf7) {
          endSysex(false);
          return;
        }
        endSysex(true); // any other status byte ends it, then is processed below
      }
      if (b < 0x80) {
        if (!status) {
          if (!running) {
            stats.dropped++;
            return;
          }
          status = running;
          need = CHANNEL_LEN[running & 0xf0];
          data = [];
        }
        data.push(b);
        pending++;
        if (data.length === need) {
          emit({ status, data });
          status = need = pending = 0;
          data = [];
        }
        return;
      }
      // A new status byte abandons any partial message.
      abandon();
      if (b < 0xf0) {
        running = b;
        status = b;
        need = CHANNEL_LEN[b & 0xf0];
        pending = 1;
        return;
      }
      running = 0; // SysEx and system common clear running status
      if (b === 0xf0) {
        sysex = [];
      } else if (b in COMMON_LEN) {
        if (COMMON_LEN[b] === 0) emit({ status: b, data: [] });
        else {
          status = b;
          need = COMMON_LEN[b];
          pending = 1;
        }
      } else {
        stats.dropped++; // 0xF4, 0xF5, stray 0xF7
      }
    }
  }

  // End of input: an open SysEx is emitted truncated, a partial message counts as dropped. Running status stays.
  function flush() {
    const out = [];
    abandon();
    if (sysex) {
      out.push({ status: 0xf0, data: sysex, truncated: true });
      stats.messages++;
      sysex = null;
    }
    return out;
  }

  function reset() {
    running = status = need = pending = 0;
    data = [];
    sysex = null;
    stats.messages = stats.dropped = 0;
  }

  return { feed, flush, reset, stats };
}

const hex = (b) => b.toString(16).padStart(2, "0");

// One-line text for a message; channels are shown 1-based.
export function describe(msg) {
  const { status, data } = msg ?? {};
  if (!Number.isInteger(status) || !Array.isArray(data)) return "invalid";
  const [d1, d2] = data;
  if (status < 0xf0) {
    const type = CHANNEL_TYPE[status & 0xf0];
    const ch = `ch${(status & 0x0f) + 1}`;
    if (type === undefined) return `status 0x${hex(status)}`;
    if (type === "pb") return `pb ${ch} ${d1 | (d2 << 7)}`;
    return CHANNEL_LEN[status & 0xf0] === 2 ? `${type} ${ch} ${d1}=${d2}` : `${type} ${ch} ${d1}`;
  }
  switch (status) {
    case 0xf0: {
      const shown = data.slice(0, 32).map((b) => (Number.isInteger(b) ? hex(b) : "??")).join(" ");
      return `sysex ${data.length}:${shown ? " " + shown : ""}${data.length > 32 ? " …" : ""}${msg.truncated ? " truncated" : ""}`;
    }
    case 0xf1: return `mtc 0x${hex(d1)}`;
    case 0xf2: return `spp ${d1 | (d2 << 7)}`;
    case 0xf3: return `song ${d1}`;
    default: return SYSTEM_TYPE[status] ?? `status 0x${hex(status)}`;
  }
}
