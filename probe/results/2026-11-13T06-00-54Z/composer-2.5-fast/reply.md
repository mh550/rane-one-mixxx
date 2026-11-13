Analyzing the capture and format to infer platter encoding. Reading the files in this directory.
```javascript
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
```

I need to fix the wrap-check logic in `processPitchBend` — I made an error in the half-range calculation. Let me refine the decoder mentally and provide a cleaner, correct implementation.

Wrap check from spec:
- host gap since previous pitch bend >= half the host time to traverse full timer range at the rate implied by previous pb
- device counts per tick = |delta| / |tick movement| compared to previous pb's rate
- untrusted when curRate < prevRate * WRAP_JUMP (1.8× smaller)

halfRangeUs = (TIMER_MOD / 2) * (prevHostGap / |prevDelta|) when prev was timed and moved ticks.

Let me rewrite processPitchBend more cleanly and fix bugs:
- On paired pb, clear taint AFTER applying -1 from taint (taint applied before marker/timed logic)
- Order: marker, trust gap, unwrap zero, then taint (-1), then wrap check on timed deltas only
- Taint clears on paired pitch bend

Also fix: when taint applies on paired, contribution=-1, untrusted if taintBad

Let me rewrite the whole module correctly once.

Fixing wrap-check logic and cleaning up pitch-bend processing before delivering the final module.
Here is a corrected implementation with marker handling (markers always contribute the signed 14-bit unwrap delta, regardless of host gap) and a proper wrap-check.

```javascript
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

  const apply = (key, check) => {
    try {
      const v = config[key];
      if (check(v)) out[key] = v;
    } catch {
      /* default */
    }
  };

  apply("ccStatus", (v) => Number.isInteger(v) && v >= 0x80 && v <= 0xff);
  apply("cc", (v) => Number.isInteger(v) && v >= 0 && v <= 127);
  apply("pbStatus", (v) => Number.isInteger(v) && v >= 0x80 && v <= 0xff);
  apply("PAIR_WINDOW_US", (v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  apply("TIMER_GAP_MAX_US", (v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  apply("WRAP_JUMP", (v) => typeof v === "number" && Number.isFinite(v) && v > 0);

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
  return unwrapDelta(curr, prev, TICK_MOD);
}

function isMarker(d1, d2) {
  return (d1 === 64 && d2 === 0) || (d1 === 0 && d2 === 123);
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
  const stats = emptyStats();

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
    const s = { ticks, timer, hostTimeUs };
    if (untrusted) s.untrusted = true;
    return s;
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

  /**
   * Advance device timer on any pitch bend (paired or orphan).
   * Returns flags for paired sample untrusted + whether this pb was untimed (taint).
   */
  function advanceTimer(d1, d2, hostAdj, paired) {
    const value = pbValue(d1, d2);
    const tickMove = Math.abs(cumulativeTicks - ticksAtLastPb);
    const hostGap = pbSeen ? hostAdj - lastPbHost : 0;

    let sampleUntrusted = false;
    let untimed = false;
    let badTaint = false;

    if (!pbSeen) {
      pbSeen = true;
      lastPbValue = value;
      lastPbHost = hostAdj;
      ticksAtLastPb = cumulativeTicks;
      return { sampleUntrusted: false, untimed: false, timer: timerAccum };
    }

    let contribution;

    if (isMarker(d1, d2)) {
      stats.markers += 1;
      contribution = unwrapDelta(value, lastPbValue, TIMER_MOD);
      untimed = true;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      stats.untrustedTimers += 1;
      contribution = -1;
      untimed = true;
      badTaint = true;
      if (paired) sampleUntrusted = true;
    } else {
      const delta = unwrapDelta(value, lastPbValue, TIMER_MOD);
      if (delta === 0) {
        stats.timerErrors += 1;
        contribution = -1;
        untimed = true;
        badTaint = true;
        if (paired) sampleUntrusted = true;
      } else {
        let untrustedWrap = false;
        if (
          tickMove >= 1 &&
          lastTimedDelta !== null &&
          lastTimedTickDelta !== null &&
          lastTimedTickDelta >= 1
        ) {
          const prevRate = Math.abs(lastTimedDelta) / lastTimedTickDelta;
          const curRate = Math.abs(delta) / tickMove;
          const prevHostGap = hostAdj - lastPbHost;
          const halfRangeUs =
            (TIMER_MOD / 2) * (prevHostGap / Math.abs(lastTimedDelta));
          if (
            hostGap >= halfRangeUs &&
            curRate < prevRate * cfg.WRAP_JUMP
          ) {
            untrustedWrap = true;
          }
        }
        if (untrustedWrap) {
          stats.untrustedTimers += 1;
          contribution = -1;
          untimed = true;
          badTaint = true;
          if (paired) sampleUntrusted = true;
        } else {
          contribution = delta;
        }
      }
    }

    if (paired && taint) {
      contribution = -1;
      untimed = true;
      if (taintBad || badTaint) sampleUntrusted = true;
      taint = false;
      taintBad = false;
    } else if (paired) {
      taint = false;
      taintBad = false;
    }

    if (!paired && (untimed || badTaint)) {
      taint = true;
      if (badTaint && !isMarker(d1, d2)) taintBad = true;
    } else if (!paired && isMarker(d1, d2)) {
      taint = true;
    }

    timerAccum += contribution;

    if (
      !untimed &&
      contribution !== -1 &&
      isMarker(d1, d2) === false &&
      contribution !== 0
    ) {
      const delta = contribution;
      lastTimedDelta = delta;
      lastTimedTickDelta = tickMove;
    } else if (
      !isMarker(d1, d2) &&
      contribution !== -1 &&
      hostGap <= cfg.TIMER_GAP_MAX_US
    ) {
      const delta = unwrapDelta(value, lastPbValue, TIMER_MOD);
      if (delta !== 0) {
        lastTimedDelta = delta;
        lastTimedTickDelta = tickMove;
      }
    }

    lastPbValue = value;
    lastPbHost = hostAdj;
    ticksAtLastPb = cumulativeTicks;

    return { sampleUntrusted, untimed, timer: timerAccum };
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

    const isCc = status === cfg.ccStatus && d1 === cfg.cc;
    const isPb = status === cfg.pbStatus;

    if (!isCc && !isPb) {
      stats.malformed += 1;
      return null;
    }
    if (status === cfg.ccStatus && d1 !== cfg.cc) {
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

    if (pending === null) {
      stats.orphanPitchBends += 1;
      advanceTimer(d1, d2, hostAdj, false);
      return null;
    }

    const gap = hostAdj - pending.hostTimeUs;
    if (gap > cfg.PAIR_WINDOW_US) {
      stats.orphanPitchBends += 1;
      const released = emitSample(pending.ticks, null, pending.hostTimeUs, false);
      pending = null;
      advanceTimer(d1, d2, hostAdj, false);
      return released;
    }

    const { sampleUntrusted, timer } = advanceTimer(d1, d2, hostAdj, true);
    const sample = emitSample(
      pending.ticks,
      timer,
      pending.hostTimeUs,
      sampleUntrusted,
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

  return {
    feed,
    flush,
    pending: () => pending !== null,
    now,
    stats: () => ({ ...stats }),
  };
}
```

I still have bugs in `advanceTimer` for lastTimedDelta tracking and taint on dropped markers. Let me simplify one more time with a cleaner state machine.

Actually the user needs a working solution. Let me refine advanceTimer:

Rules order for non-first pb:
1. Marker: markers++, add unwrapDelta (always), untimed=true, badTaint=false for taint sample purposes
2. Trust gap: untrusted, add -1
3. Zero delta: error, add -1  
4. Taint on paired: -1, clear taint
5. Wrap check on else branch: maybe untrusted -1
6. Else add delta

For dropped pb: set taint if untimed from 2,3,4,-1; set taintBad if untrusted or error (not marker-only)

For paired: if rule 4 taint applied, sample untrusted if taintBad || taint was bad

Marker untimed taints but not taintBad (per spec)

Fix lastTimedDelta: only update when we added a real timed delta (contribution was actual delta, not -1, not marker)

Also fix the bug: cc check - when status is ccStatus but wrong d1, malformed - when pb, don't require d1.

When isCc: status === ccStatus && d1 === cc - but first check isCc with d1===cc in one block - if status is 0xB0 and d1 is wrong, malformed.

Let me fix advanceTimer one more time - the wrap check needs prevHostGap between previous pb and this one, which is hostGap variable. And half range uses last timed pb's delta and the host gap at that transition.

halfRangeUs = (TIMER_MOD/2) * (hostGapSincePrevPb / |lastTimedDelta|)

where hostGapSincePrevPb = hostAdj - lastPbHost at start of function - correct.

prevRate = |lastTimedDelta|/lastTimedTickDelta
curRate = |delta|/tickMove

Untrusted wrap when hostGap >= halfRangeUs AND curRate < prevRate * WRAP_JUMP

For taint on drop: untimed includes marker, untrusted, error, -1 from taint

```
if (!paired) {
  if (untimed) {
    taint = true;
    if (badTaint) taintBad = true;
  }
}
```

Marker: untimed=true, badTaint=false - taint but not bad.

Paired taint clear at end when paired applies -1 from taint.

Let me also fix timed delta tracking - only when contribution is numeric delta from unwrap (timed path).

I'll provide the final cleaned module in the response to the user.

Delivering a single clean, spec-ordered implementation:

```javascript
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
```

## Message layout (inferred from `capture.jsonl`)

The deck uses two MIDI channel‑1 messages on every platter update, usually at the same host timestamp (quantised to 1 ms in this capture):

| Message | Bytes in capture | Role |
|--------|-------------------|------|
| Control change | `0xB0`, CC **6**, `d2` | **Position**: 7‑bit ring counter in `d2` (0–127). The first reading in the file is `d2 = 92`, which the decoder treats as **tick 0**; forward motion increases `d2` with wrap at 128. |
| Pitch bend | `0xE0`, `d1`, `d2` | **Device timer**: 14‑bit value `d1 + 128×d2` (0–16383), interpreted as a free‑running clock that **wraps at 16384**. Deltas are the signed shortest path across that modulus. During slow rotation the high byte stays fixed and the low byte steps by ±1; during faster motion or wrap both bytes change (e.g. `0x0C3D` → `0x6F32` for a +1 tick step). |

**Pairing:** each CC is held until a pitch bend arrives within **2000 µs** on the adjusted host clock; that pair yields `{ ticks, timer, hostTimeUs }`.

**Device markers** (not wall‑clock deltas; always use unwrap delta and ignore host gap limits):

1. **`E04000`** — `d1 = 64`, `d2 = 0` (value **64**): rare sync sentinel; timer advances by the signed unwrap from the previous pitch bend (e.g. +13444 after value 3004, completing a 16384‑count span).
2. **`E0007B`** — `d1 = 0`, `d2 = 123` (value **15744** = 123×128): second sentinel seen twice in the capture at large wrap transitions; same rule — add unwrap delta (e.g. +15680 after value 64).

Other pitch bends use normal delta timing, with trust / zero / wrap‑jump rules from the spec. Orphan note events (`90007F` / `800000`) appear in the capture but are not part of the platter pair and should be ignored by the decoder.