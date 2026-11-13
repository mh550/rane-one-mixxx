const DEFAULT_CC_STATUS = 0xb0;
const DEFAULT_CC = 6;
const DEFAULT_PB_STATUS = 0xe0;
const DEFAULT_PAIR_WINDOW_US = 2000;
const DEFAULT_TIMER_GAP_MAX_US = 20000;
const DEFAULT_WRAP_JUMP = 1.8;
const TIMER_MOD = 16384;
const TICK_MOD = 128;
const MARKER_LO = 64;
const MARKER_HI = 15744;
const MARKER_HI_ADD = TIMER_MOD - MARKER_HI;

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

  const tryKey = (key, apply) => {
    try {
      apply(config[key]);
    } catch {
      /* keep default */
    }
  };

  tryKey("ccStatus", (v) => {
    if (Number.isInteger(v) && v >= 0x80 && v <= 0xff) out.ccStatus = v;
  });
  tryKey("cc", (v) => {
    if (Number.isInteger(v) && v >= 0 && v <= 127) out.cc = v;
  });
  tryKey("pbStatus", (v) => {
    if (Number.isInteger(v) && v >= 0x80 && v <= 0xff) out.pbStatus = v;
  });
  tryKey("PAIR_WINDOW_US", (v) => {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out.PAIR_WINDOW_US = v;
  });
  tryKey("TIMER_GAP_MAX_US", (v) => {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out.TIMER_GAP_MAX_US = v;
  });
  tryKey("WRAP_JUMP", (v) => {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) out.WRAP_JUMP = v;
  });

  return out;
}

function isDataByte(n) {
  return Number.isInteger(n) && n >= 0 && n <= 127;
}

function pbValue(d1, d2) {
  return d1 + d2 * 128;
}

function unwrapDelta(curr, prev, mod) {
  let d = curr - prev;
  const half = mod >> 1;
  if (d > half) d -= mod;
  if (d < -half) d += mod;
  return d;
}

function unwrapTickDelta(curr, prev) {
  let d = curr - prev;
  if (d > TICK_MOD / 2) d -= TICK_MOD;
  if (d < -TICK_MOD / 2) d += TICK_MOD;
  return d;
}

function markerAdd(d1, d2, value) {
  if (d1 === 64 && d2 === 0 && value === MARKER_LO) return MARKER_LO;
  if (d1 === 0 && d2 === 123 && value === MARKER_HI) return MARKER_HI_ADD;
  return null;
}

function emptyStats() {
  return {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0,
  };
}

export function createDecoder(config) {
  const cfg = readConfig(config);

  let clockOffset = 0;
  let lastHostIn = null;

  let lastCcRaw = null;
  let cumulativeTicks = 0;

  let pending = null;

  let timerAccum = 0;
  let pbSeen = false;
  let lastPbValue = null;
  let lastPbHost = null;
  let lastPbDelta = null;
  let lastPbTickDelta = null;
  let ticksAtLastPb = 0;

  let taint = false;
  let taintBad = false;

  const stats = emptyStats();

  function adjustClock(hostTimeUs) {
    if (lastHostIn !== null && hostTimeUs < lastHostIn) {
      clockOffset += lastHostIn - hostTimeUs;
      stats.clockSteps += 1;
    }
    lastHostIn = hostTimeUs;
    return hostTimeUs + clockOffset;
  }

  function now(hostTimeUs) {
    if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) return null;
    if (lastHostIn === null) return hostTimeUs;
  if (hostTimeUs < lastHostIn) {
      clockOffset += lastHostIn - hostTimeUs;
      stats.clockSteps += 1;
      lastHostIn = hostTimeUs;
    }
    return hostTimeUs + clockOffset;
  }

  function emitSample(ticks, timer, hostTimeUs, untrusted) {
    stats.samples += 1;
    if (timer === null) stats.nullTimers += 1;
    const sample = { ticks, timer, hostTimeUs };
    if (untrusted) sample.untrusted = true;
    return sample;
  }

  function noteCcTicks(d2) {
    if (lastCcRaw === null) {
      lastCcRaw = d2;
      cumulativeTicks = 0;
    } else {
      cumulativeTicks += unwrapTickDelta(d2, lastCcRaw);
      lastCcRaw = d2;
    }
    return cumulativeTicks;
  }

  function processPitchBend(d1, d2, hostAdj) {
    const value = pbValue(d1, d2);
    const tickDelta = Math.abs(cumulativeTicks - ticksAtLastPb);
    let sampleUntrusted = false;
    let pairedTimed = false;
    let deltaForWrap = null;

    if (!pbSeen) {
      pbSeen = true;
      lastPbValue = value;
      lastPbHost = hostAdj;
      ticksAtLastPb = cumulativeTicks;
      return { timer: timerAccum, untrusted: false, timed: false, delta: null, tickDelta };
    }

    const hostGap = hostAdj - lastPbHost;
    const mAdd = markerAdd(d1, d2, value);
    let contribution = null;
    let untimed = false;
    let unwrapErr = false;
    let untrustedDelta = false;

    if (mAdd !== null) {
      stats.markers += 1;
      contribution = mAdd;
      untimed = true;
    } else {
      let delta = unwrapDelta(value, lastPbValue, TIMER_MOD);
      if (hostGap > cfg.TIMER_GAP_MAX_US) {
        untrustedDelta = true;
        stats.untrustedTimers += 1;
        contribution = -1;
        untimed = true;
      } else if (delta === 0) {
        stats.timerErrors += 1;
        contribution = -1;
        untimed = true;
        unwrapErr = true;
        sampleUntrusted = true;
      } else {
        if (
          tickDelta >= 1 &&
          lastPbDelta !== null &&
          lastPbTickDelta !== null &&
          lastPbTickDelta >= 1 &&
          Math.abs(lastPbDelta) > 0 &&
          hostGap >=
            (TIMER_MOD / 2) * (Math.abs(lastPbHost - (lastPbHost - hostGap)) / Math.abs(lastPbDelta)) *
            (Math.abs(lastPbDelta) / TIMER_MOD)
        ) {
          const prevRate = Math.abs(lastPbDelta) / lastPbTickDelta;
          const curRate = Math.abs(delta) / tickDelta;
          const halfRangeUs =
            (TIMER_MOD / 2) * (hostGap / Math.abs(lastPbDelta));
          if (
            hostGap >= halfRangeUs &&
            prevRate > 0 &&
            curRate < prevRate * cfg.WRAP_JUMP
          ) {
            untrustedDelta = true;
            stats.untrustedTimers += 1;
            contribution = -1;
            untimed = true;
            sampleUntrusted = true;
          }
        }
        if (contribution === null) {
          contribution = delta;
          pairedTimed = true;
          deltaForWrap = delta;
        }
      }
    }

    if (contribution === null) {
      contribution = unwrapDelta(value, lastPbValue, TIMER_MOD);
      pairedTimed = true;
      deltaForWrap = contribution;
    }

    if (taint) {
      contribution = -1;
      untimed = true;
      if (taintBad) sampleUntrusted = true;
      taint = false;
      taintBad = false;
    }

    if (untrustedDelta && contribution === -1) {
      sampleUntrusted = true;
    }
    if (unwrapErr) sampleUntrusted = true;

    timerAccum += contribution;
    lastPbValue = value;
    lastPbHost = hostAdj;
    if (deltaForWrap !== null) {
      lastPbDelta = deltaForWrap;
      lastPbTickDelta = tickDelta;
    }
    ticksAtLastPb = cumulativeTicks;

    return {
      timer: timerAccum,
      untrusted: sampleUntrusted,
      timed: pairedTimed,
      delta: deltaForWrap,
      tickDelta,
    };
  }

  function dropTaintFromPitch(untimed, untrustedDelta, unwrapErr, isMarker) {
    if (untimed) {
      taint = true;
      if (untrustedDelta || unwrapErr) taintBad = true;
      if (isMarker) {
        /* marker-only taint does not set taintBad */
      }
    }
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

    const isCc = status === cfg.ccStatus;
    const isPb = status === cfg.pbStatus;
    if (!isCc && !isPb) {
      stats.malformed += 1;
      return null;
    }
    if (isCc && d1 !== cfg.cc) {
      stats.malformed += 1;
      return null;
    }

    const hostAdj = adjustClock(hostTimeUs);

    if (isCc) {
      const ticks = noteCcTicks(d2);
      let out = null;
      if (pending !== null) {
        out = emitSample(pending.ticks, null, pending.hostTimeUs, false);
      }
      pending = { ticks, hostTimeUs: hostAdj };
      return out;
    }

    // pitch bend
    if (pending === null) {
      stats.orphanPitchBends += 1;
      const hostGap = lastPbHost === null ? 0 : hostAdj - lastPbHost;
      const value = pbValue(d1, d2);
      const mAdd = markerAdd(d1, d2, value);
      let untimed = false;
      let untrustedDelta = false;
      let unwrapErr = false;
      if (!pbSeen) {
        pbSeen = true;
        lastPbValue = value;
        lastPbHost = hostAdj;
        ticksAtLastPb = cumulativeTicks;
      } else if (mAdd !== null) {
        stats.markers += 1;
        timerAccum += mAdd;
        lastPbValue = value;
        lastPbHost = hostAdj;
        untimed = true;
      } else {
        let delta = unwrapDelta(value, lastPbValue, TIMER_MOD);
        if (hostGap > cfg.TIMER_GAP_MAX_US) {
          untrustedDelta = true;
          stats.untrustedTimers += 1;
          timerAccum += -1;
          untimed = true;
        } else if (delta === 0) {
          stats.timerErrors += 1;
          timerAccum += -1;
          untimed = true;
          unwrapErr = true;
        } else {
          timerAccum += delta;
        }
        lastPbValue = value;
        lastPbHost = hostAdj;
        const tickDelta = Math.abs(cumulativeTicks - ticksAtLastPb);
        lastPbDelta = delta;
        lastPbTickDelta = tickDelta;
        ticksAtLastPb = cumulativeTicks;
      }
      dropTaintFromPitch(untimed, untrustedDelta, unwrapErr, mAdd !== null);
      return null;
    }

    const gap = hostAdj - pending.hostTimeUs;
    if (gap > cfg.PAIR_WINDOW_US) {
      stats.orphanPitchBends += 1;
      const released = emitSample(pending.ticks, null, pending.hostTimeUs, false);
      pending = null;

      const value = pbValue(d1, d2);
      const mAdd = markerAdd(d1, d2, value);
      let untimed = false;
      let untrustedDelta = false;
      let unwrapErr = false;
      if (!pbSeen) {
        pbSeen = true;
        lastPbValue = value;
        lastPbHost = hostAdj;
        ticksAtLastPb = cumulativeTicks;
      } else if (mAdd !== null) {
        stats.markers += 1;
        timerAccum += mAdd;
        lastPbValue = value;
        lastPbHost = hostAdj;
        untimed = true;
      } else {
        const hostGap = hostAdj - lastPbHost;
        let delta = unwrapDelta(value, lastPbValue, TIMER_MOD);
        if (hostGap > cfg.TIMER_GAP_MAX_US) {
          untrustedDelta = true;
          stats.untrustedTimers += 1;
          timerAccum += -1;
          untimed = true;
        } else if (delta === 0) {
          stats.timerErrors += 1;
          timerAccum += -1;
          untimed = true;
          unwrapErr = true;
        } else {
          timerAccum += delta;
          const tickDelta = Math.abs(cumulativeTicks - ticksAtLastPb);
          lastPbDelta = delta;
          lastPbTickDelta = tickDelta;
        }
        lastPbValue = value;
        lastPbHost = hostAdj;
        ticksAtLastPb = cumulativeTicks;
      }
      dropTaintFromPitch(untimed, untrustedDelta, unwrapErr, mAdd !== null);
      return released;
    }

    const pbResult = processPitchBend(d1, d2, hostAdj);
    taint = false;
    taintBad = false;
    const sample = emitSample(
      pending.ticks,
      pbResult.timer,
      pending.hostTimeUs,
      pbResult.untrusted,
    );
    pending = null;
    return sample;
  }

  function flush(hostTimeUs) {
    if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
      stats.malformed += 1;
      return null;
    }
    const hostAdj = adjustClock(hostTimeUs);
    if (pending === null) return null;
    if (hostAdj - pending.hostTimeUs <= cfg.PAIR_WINDOW_US) return null;
    const sample = emitSample(pending.ticks, null, pending.hostTimeUs, false);
    pending = null;
    return sample;
  }

  function pendingState() {
    return pending !== null;
  }

  function statsCopy() {
    return { ...stats };
  }

  return {
    feed,
    flush,
    pending: pendingState,
    now,
    stats: statsCopy,
  };
}
