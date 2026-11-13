Analyzing the capture and format docs to infer platter message encoding. Reading the directory contents.


Here is a decoder based on the capture: platter position is CC `B0` / controller `6` (value in `d2`, 7-bit); device time is pitch bend `E0` with a 14-bit value `d1 + 128*d2`; the only marker in the file is `E04000` (value 64).

```javascript
const DEFAULT_CC_STATUS = 0xb0;
const DEFAULT_CC = 6;
const DEFAULT_PB_STATUS = 0xe0;
const DEFAULT_PAIR_WINDOW_US = 2000;
const DEFAULT_TIMER_GAP_MAX_US = 20000;
const DEFAULT_WRAP_JUMP = 1.8;
const DEFAULT_TIMER_MOD = 16384;
const DEFAULT_TICK_MOD = 128;
const DEFAULT_MARKER_VALUE = 64;
const DEFAULT_MARKER_ADD = 0;

function isPlainObject(v) {
  if (v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

function safeGet(obj, key) {
  try {
    return obj[key];
  } catch {
    return undefined;
  }
}

function readIntInRange(v, lo, hi) {
  if (typeof v !== "number" || !Number.isInteger(v)) return null;
  if (v < lo || v > hi) return null;
  return v;
}

function readFiniteGE0(v) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return v;
}

function readFinitePos(v) {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  return v;
}

function resolveConfig(config) {
  const out = {
    ccStatus: DEFAULT_CC_STATUS,
    cc: DEFAULT_CC,
    pbStatus: DEFAULT_PB_STATUS,
    PAIR_WINDOW_US: DEFAULT_PAIR_WINDOW_US,
    TIMER_GAP_MAX_US: DEFAULT_TIMER_GAP_MAX_US,
    WRAP_JUMP: DEFAULT_WRAP_JUMP,
    TIMER_MOD: DEFAULT_TIMER_MOD,
    TICK_MOD: DEFAULT_TICK_MOD,
    MARKER_VALUE: DEFAULT_MARKER_VALUE,
    MARKER_ADD: DEFAULT_MARKER_ADD,
  };
  if (!isPlainObject(config)) return out;

  const cs = readIntInRange(safeGet(config, "ccStatus"), 0x80, 0xff);
  if (cs !== null) out.ccStatus = cs;
  const cc = readIntInRange(safeGet(config, "cc"), 0, 127);
  if (cc !== null) out.cc = cc;
  const ps = readIntInRange(safeGet(config, "pbStatus"), 0x80, 0xff);
  if (ps !== null) out.pbStatus = ps;
  const pw = readFiniteGE0(safeGet(config, "PAIR_WINDOW_US"));
  if (pw !== null) out.PAIR_WINDOW_US = pw;
  const tg = readFiniteGE0(safeGet(config, "TIMER_GAP_MAX_US"));
  if (tg !== null) out.TIMER_GAP_MAX_US = tg;
  const wj = readFinitePos(safeGet(config, "WRAP_JUMP"));
  if (wj !== null) out.WRAP_JUMP = wj;

  const tm = safeGet(config, "TIMER_MOD");
  if (typeof tm === "number" && Number.isFinite(tm) && tm > 0) out.TIMER_MOD = tm | 0;
  const tk = safeGet(config, "TICK_MOD");
  if (typeof tk === "number" && Number.isFinite(tk) && tk > 0) out.TICK_MOD = tk | 0;
  const mv = safeGet(config, "MARKER_VALUE");
  if (typeof mv === "number" && Number.isInteger(mv)) out.MARKER_VALUE = mv;
  const ma = safeGet(config, "MARKER_ADD");
  if (typeof ma === "number" && Number.isFinite(ma)) out.MARKER_ADD = ma | 0;

  return out;
}

function unwrapDelta(prev, cur, mod) {
  let d = cur - prev;
  const half = mod >> 1;
  if (d > half) d -= mod;
  if (d < -half) d += mod;
  return d;
}

function unwrapTickDiff(prev, cur, mod) {
  let d = cur - prev;
  const half = mod >> 1;
  if (d > half) d -= mod;
  if (d < -half) d += mod;
  return d;
}

export function createDecoder(config) {
  const cfg = resolveConfig(config);
  const {
    ccStatus,
    cc,
    pbStatus,
    PAIR_WINDOW_US,
    TIMER_GAP_MAX_US,
    WRAP_JUMP,
    TIMER_MOD,
    TICK_MOD,
    MARKER_VALUE,
    MARKER_ADD,
  } = cfg;

  const stats = {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0,
  };

  let clockOffset = 0;
  let lastInputHost = null;

  let pending = null;

  let ticksOrigin = null;
  let lastRawTick = null;
  let cumulativeTicks = 0;

  let pbSeen = false;
  let lastPbValue = 0;
  let lastPbHost = 0;
  let cumulativeTimer = 0;

  let lastPbTicks = null;
  let prevTimedDelta = null;
  let prevTickDelta = 0;

  let dropTaint = false;
  let dropTaintBad = false;

  function mapHost(hostTimeUs) {
    if (lastInputHost !== null && hostTimeUs < lastInputHost) {
      clockOffset += lastInputHost - hostTimeUs;
      stats.clockSteps += 1;
    }
    lastInputHost = hostTimeUs;
    return hostTimeUs + clockOffset;
  }

  function validMsg(status, d1, d2) {
    if (!Number.isInteger(status) || status < 0 || status > 255) return false;
    if (!Number.isInteger(d1) || d1 < 0 || d1 > 127) return false;
    if (!Number.isInteger(d2) || d2 < 0 || d2 > 127) return false;
    if (status !== ccStatus && status !== pbStatus) return false;
    if (status === ccStatus && d1 !== cc) return false;
    return true;
  }

  function computeTicks(rawD2) {
    if (ticksOrigin === null) {
      ticksOrigin = rawD2;
      lastRawTick = rawD2;
      cumulativeTicks = 0;
      return 0;
    }
    const diff = unwrapTickDiff(lastRawTick, rawD2, TICK_MOD);
    lastRawTick = rawD2;
    cumulativeTicks += diff;
    return cumulativeTicks;
  }

  function isMarker(pbValue) {
    return pbValue === MARKER_VALUE;
  }

  function applyDropTaint(untimed, untrusted, isError) {
    if (!untimed) return;
    dropTaint = true;
    if (untrusted || isError) dropTaintBad = true;
  }

  /**
   * @returns {{ sampleUntrusted: boolean }}
   */
  function advanceTimer(pbValue, hostT, tickAtPb, paired) {
    const result = { sampleUntrusted: false };

    if (!pbSeen) {
      pbSeen = true;
      lastPbValue = pbValue;
      lastPbHost = hostT;
      if (tickAtPb !== null) lastPbTicks = tickAtPb;
      return result;
    }

    const hostGap = hostT - lastPbHost;
    const delta = unwrapDelta(lastPbValue, pbValue, TIMER_MOD);
    const tickDelta =
      tickAtPb !== null && lastPbTicks !== null
        ? Math.abs(tickAtPb - lastPbTicks)
        : 0;

    let add = delta;
    let untimed = false;
    let untrusted = false;
    let isError = false;
    let timed = false;

    if (isMarker(pbValue)) {
      stats.markers += 1;
      add = MARKER_ADD;
      untimed = true;
    } else if (hostGap > TIMER_GAP_MAX_US) {
      stats.untrustedTimers += 1;
      add = -1;
      untimed = true;
      untrusted = true;
    } else if (delta === 0) {
      stats.timerErrors += 1;
      add = -1;
      untimed = true;
      isError = true;
    } else if (paired && dropTaint) {
      const bad = dropTaintBad;
      dropTaint = false;
      dropTaintBad = false;
      add = -1;
      untimed = true;
      if (bad) result.sampleUntrusted = true;
    } else {
      let wrapFail = false;
      if (
        tickDelta >= 1 &&
        prevTimedDelta !== null &&
        Math.abs(prevTimedDelta) >= 1 &&
        prevTickDelta >= 1
      ) {
        const rangeUs = (TIMER_MOD * hostGap) / Math.abs(prevTimedDelta);
        const rateNow = Math.abs(delta) / tickDelta;
        const ratePrev = Math.abs(prevTimedDelta) / prevTickDelta;
        if (hostGap >= rangeUs / 2 && rateNow <= ratePrev / WRAP_JUMP) {
          wrapFail = true;
        }
      }
      if (wrapFail) {
        stats.untrustedTimers += 1;
        add = -1;
        untimed = true;
        untrusted = true;
      } else {
        timed = true;
        add = delta;
      }
    }

    if (paired && dropTaint) {
      dropTaint = false;
      dropTaintBad = false;
    }

    cumulativeTimer += add;

    if (untrusted || isError) result.sampleUntrusted = true;

    if (timed) {
      prevTimedDelta = delta;
      prevTickDelta = tickDelta;
    }

    lastPbValue = pbValue;
    lastPbHost = hostT;
    if (tickAtPb !== null) lastPbTicks = tickAtPb;

    if (!paired) {
      applyDropTaint(untimed, untrusted, isError);
    }

    return result;
  }

  function sampleFromPending(pendingCc, timerVal, extraUntrusted) {
    const s = {
      ticks: pendingCc.ticks,
      timer: timerVal,
      hostTimeUs: pendingCc.hostTimeUs,
    };
    if (timerVal !== null && extraUntrusted) s.untrusted = true;
    return s;
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
        stats.malformed += 1;
        return null;
      }
      if (!validMsg(status, d1, d2)) {
        stats.malformed += 1;
        return null;
      }

      const hostT = mapHost(hostTimeUs);

      if (status === ccStatus) {
        const ticks = computeTicks(d2);
        const next = { ticks, hostTimeUs: hostT, raw: d2 };
        if (pending !== null) {
          stats.samples += 1;
          stats.nullTimers += 1;
          const out = sampleFromPending(pending, null, false);
          pending = next;
          return out;
        }
        pending = next;
        return null;
      }

      const pbValue = d1 + 128 * d2;
      const tickAtPb = pending !== null ? pending.ticks : lastPbTicks;

      if (pending === null) {
        advanceTimer(pbValue, hostT, tickAtPb, false);
        stats.orphanPitchBends += 1;
        return null;
      }

      const gap = hostT - pending.hostTimeUs;
      if (gap > PAIR_WINDOW_US) {
        advanceTimer(pbValue, hostT, pending.ticks, false);
        stats.orphanPitchBends += 1;
        stats.samples += 1;
        stats.nullTimers += 1;
        const out = sampleFromPending(pending, null, false);
        pending = null;
        return out;
      }

      const tr = advanceTimer(pbValue, hostT, pending.ticks, true);
      const timerOut = cumulativeTimer;
      const out = sampleFromPending(pending, timerOut, tr.sampleUntrusted);
      pending = null;
      stats.samples += 1;
      return out;
    },

    flush(hostTimeUs) {
      if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
        stats.malformed += 1;
        return null;
      }
      const hostT = mapHost(hostTimeUs);
      if (pending === null) return null;
      if (hostT - pending.hostTimeUs > PAIR_WINDOW_US) {
        stats.samples += 1;
        stats.nullTimers += 1;
        const out = sampleFromPending(pending, null, false);
        pending = null;
        return out;
      }
      return null;
    },

    pending() {
      return pending !== null;
    },

    now(hostTimeUs) {
      if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
        return null;
      }
      return mapHost(hostTimeUs);
    },

    stats() {
      return { ...stats };
    },
  };
}
```

## Message layout (inferred)

**Platter pair (channel 1 in the capture)**  
Each host-time step that reports platter motion is normally two MIDI messages at the same quantized `t_us` (often 1 ms apart later in the file):

| Message | Bytes (example) | Role |
|--------|------------------|------|
| Control change | `B0 06 xx` — status `0xB0`, `d1 = 6` (CC number), `d2 = position` | **Position**: low 7 bits of a rotary encoder in `d2` (0–127). Forward rotation increases `d2`. The field wraps modulo **128**; the decoder unwraps into signed steps and reports cumulative `ticks` with the **first** CC sample at **0**. |
| Pitch bend | `E0 ll hh` — status `0xE0`, value `ll + 128·hh` | **Device clock**: a **14-bit** counter (same packing as MIDI pitch bend, 0–16383). Deltas are computed with signed wrap modulo **16384**. Cumulative `timer` uses the **first paired** pitch bend as **0** and is never re-based. |

Defaults `ccStatus = 0xB0`, `cc = 6`, `pbStatus = 0xE0` match every platter row in `capture.jsonl`. Other messages (`90007F` note on, etc.) are ignored by this deck decoder.

**Marker**  
Three times the capture sends pitch bend `E04000` (`d1 = 64`, `d2 = 0`, assembled value **64**). That value does not continue the local timestamp sequence (e.g. after `7820` or `13627` a normal delta would be thousands of counts). It is treated as a **device marker**: counted in `markers`, adds **0** to `timer` (config `MARKER_ADD`), still updates the pitch-bend reference to 64, and does not mark the sample `untrusted`.

**Wrapping behavior**  
- Ticks: 7-bit in CC `d2`, period **128**.  
- Timer: 14-bit in pitch-bend data, period **16384**.  
- Rule 5 (“wrap check”) uses `TIMER_MOD` and compares host gap to half the time to traverse the full timer range at the previous timed rate when ticks/step suddenly drops by factor ≥ `WRAP_JUMP` (1.8).