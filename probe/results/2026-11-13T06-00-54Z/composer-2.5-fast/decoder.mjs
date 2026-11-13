const DEFAULT_CC_STATUS = 0xb0;
const DEFAULT_CC = 6;
const DEFAULT_PB_STATUS = 0xe0;
const DEFAULT_PAIR_WINDOW_US = 2000;
const DEFAULT_TIMER_GAP_MAX_US = 20000;
const DEFAULT_WRAP_JUMP = 1.8;
const TIMER_MOD = 16384;
const TICK_MOD = 128;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function readConfig(config) {
  const out = {
    ccStatus: DEFAULT_CC_STATUS,
    cc: DEFAULT_CC,
    pbStatus: DEFAULT_PB_STATUS,
    PAIR_WINDOW_US: DEFAULT_PAIR_WINDOW_US,
    TIMER_GAP_MAX_US: DEFAULT_TIMER_GAP_MAX_US,
    WRAP_JUMP: DEFAULT_WRAP_JUMP,
  };
  if (!isPlainObject(config)) return out;
  const pick = (key, ok) => {
    try {
      const v = config[key];
      if (ok(v)) out[key] = v;
    } catch {
      /* default */
    }
  };
  pick("ccStatus", (v) => Number.isInteger(v) && v >= 0x80 && v <= 0xff);
  pick("cc", (v) => Number.isInteger(v) && v >= 0 && v <= 127);
  pick("pbStatus", (v) => Number.isInteger(v) && v >= 0x80 && v <= 0xff);
  pick("PAIR_WINDOW_US", (v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  pick("TIMER_GAP_MAX_US", (v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  pick("WRAP_JUMP", (v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  return out;
}

function isDataByte(n) {
  return Number.isInteger(n) && n >= 0 && n <= 127;
}

function pbValue(d1, d2) {
  return d1 + d2 * 128;
}

function unwrapSigned(curr, prev, mod) {
  let d = curr - prev;
  const half = mod >> 1;
  if (d > half) d -= mod;
  if (d < -half) d += mod;
  return d;
}

function isMarker(d1, d2) {
  return (d1 === 64 && d2 === 0) || (d1 === 0 && d2 === 123);
}

export function createDecoder(config) {
  const cfg = readConfig(config);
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
  let lastHostIn = null;

  let lastCcRaw = null;
  let cumulativeTicks = 0;

  let pending = null;

  let timerAccum = 0;
  let pbSeen = false;
  let lastPbValue = null;
  let lastPbHost = null;
  let lastTimedDelta = null;
  let lastTimedTickDelta = null;
  let ticksAtLastPb = 0;

  let taint = false;
  let taintBad = false;

  function toClock(hostTimeUs) {
    if (lastHostIn !== null && hostTimeUs < lastHostIn) {
      clockOffset += lastHostIn - hostTimeUs;
      stats.clockSteps += 1;
    }
    lastHostIn = hostTimeUs;
    return hostTimeUs + clockOffset;
  }

  function now(hostTimeUs) {
    if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) return null;
    return toClock(hostTimeUs);
  }

  function emit(ticks, timer, hostTimeUs, untrusted) {
    stats.samples += 1;
    if (timer === null) stats.nullTimers += 1;
    const sample = { ticks, timer, hostTimeUs };
    if (untrusted) sample.untrusted = true;
    return sample;
  }

  function ccTicks(d2) {
    if (lastCcRaw === null) {
      lastCcRaw = d2;
      cumulativeTicks = 0;
    } else {
      cumulativeTicks += unwrapSigned(d2, lastCcRaw, TICK_MOD);
      lastCcRaw = d2;
    }
    return cumulativeTicks;
  }

  function handlePitchBend(d1, d2, hostAdj, paired) {
    const value = pbValue(d1, d2);
    const tickMove = Math.abs(cumulativeTicks - ticksAtLastPb);
    const hostGap = pbSeen ? hostAdj - lastPbHost : 0;

    let sampleUntrusted = false;

    if (!pbSeen) {
      pbSeen = true;
      lastPbValue = value;
      lastPbHost = hostAdj;
      ticksAtLastPb = cumulativeTicks;
      return { timer: timerAccum, sampleUntrusted: false };
    }

    let contribution = 0;
    let untimed = false;
    let poison = false;

    if (isMarker(d1, d2)) {
      stats.markers += 1;
      contribution = unwrapSigned(value, lastPbValue, TIMER_MOD);
      untimed = true;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      stats.untrustedTimers += 1;
      contribution = -1;
      untimed = true;
      poison = true;
      if (paired) sampleUntrusted = true;
    } else {
      const delta = unwrapSigned(value, lastPbValue, TIMER_MOD);
      if (delta === 0) {
        stats.timerErrors += 1;
        contribution = -1;
        untimed = true;
        poison = true;
        if (paired) sampleUntrusted = true;
      } else {
        let wrapFail = false;
        if (
          tickMove >= 1 &&
          lastTimedDelta !== null &&
          lastTimedTickDelta !== null &&
          lastTimedTickDelta >= 1
        ) {
          const prevRate = Math.abs(lastTimedDelta) / lastTimedTickDelta;
          const curRate = Math.abs(delta) / tickMove;
          const halfRangeUs =
            (TIMER_MOD / 2) * (hostGap / Math.abs(lastTimedDelta));
          if (hostGap >= halfRangeUs && curRate < prevRate * cfg.WRAP_JUMP) {
            wrapFail = true;
          }
        }
        if (wrapFail) {
          stats.untrustedTimers += 1;
          contribution = -1;
          untimed = true;
          poison = true;
          if (paired) sampleUntrusted = true;
        } else {
          contribution = delta;
          lastTimedDelta = delta;
          lastTimedTickDelta = tickMove;
        }
      }
    }

    if (paired) {
      if (taint) {
        contribution = -1;
        untimed = true;
        if (taintBad) sampleUntrusted = true;
      }
      taint = false;
      taintBad = false;
    } else if (untimed) {
      taint = true;
      if (poison) taintBad = true;
    }

    timerAccum += contribution;
    lastPbValue = value;
    lastPbHost = hostAdj;
    ticksAtLastPb = cumulativeTicks;

    return { timer: timerAccum, sampleUntrusted };
  }

  function feed(status, d1, d2, hostTimeUs) {
    if (
      typeof status !== "number" ||
      !Number.isInteger(status) ||
      status < 0 ||
      status > 255 ||
      !isDataByte(d1) ||
      !isDataByte(d2) ||
      typeof hostTimeUs !== "number" ||
      !Number.isFinite(hostTimeUs)
    ) {
      stats.malformed += 1;
      return null;
    }

    if (status === cfg.ccStatus) {
      if (d1 !== cfg.cc) {
        stats.malformed += 1;
        return null;
      }
    } else if (status !== cfg.pbStatus) {
      stats.malformed += 1;
      return null;
    }

    const hostAdj = toClock(hostTimeUs);

    if (status === cfg.ccStatus) {
      const ticks = ccTicks(d2);
      let out = null;
      if (pending !== null) {
        out = emit(pending.ticks, null, pending.hostTimeUs, false);
      }
      pending = { ticks, hostTimeUs: hostAdj };
      return out;
    }

    if (pending === null) {
      stats.orphanPitchBends += 1;
      handlePitchBend(d1, d2, hostAdj, false);
      return null;
    }

    const pairGap = hostAdj - pending.hostTimeUs;
    if (pairGap > cfg.PAIR_WINDOW_US) {
      stats.orphanPitchBends += 1;
      const out = emit(pending.ticks, null, pending.hostTimeUs, false);
      pending = null;
      handlePitchBend(d1, d2, hostAdj, false);
      return out;
    }

    const { timer, sampleUntrusted } = handlePitchBend(d1, d2, hostAdj, true);
    const sample = emit(pending.ticks, timer, pending.hostTimeUs, sampleUntrusted);
    pending = null;
    return sample;
  }

  function flush(hostTimeUs) {
    if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
      stats.malformed += 1;
      return null;
    }
    const hostAdj = toClock(hostTimeUs);
    if (pending === null) return null;
    if (hostAdj - pending.hostTimeUs <= cfg.PAIR_WINDOW_US) return null;
    const sample = emit(pending.ticks, null, pending.hostTimeUs, false);
    pending = null;
    return sample;
  }

  return {
    feed,
    flush,
    pending: () => pending !== null,
    now,
    stats: () => ({ ...stats }),
  };
}
