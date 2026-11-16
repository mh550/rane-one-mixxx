const DEFAULTS = {
  ccStatus: 0xb0,
  cc: 6,
  pbStatus: 0xe0,
  PAIR_WINDOW_US: 2000,
  TIMER_GAP_MAX_US: 20000,
  WRAP_JUMP: 1.8,
  TIMER_MOD: 16384,
};

function isPlainObject(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  return true;
}

function intInRange(v, lo, hi) {
  return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
}

function finiteNonNeg(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function finitePos(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function readConfig(config) {
  const out = { ...DEFAULTS };
  if (!isPlainObject(config)) return out;
  const pick = (key, ok, assign) => {
    try {
      if (!Object.prototype.hasOwnProperty.call(config, key)) return;
      const v = config[key];
      if (ok(v)) assign(v);
    } catch {
      /* all defaults */
    }
  };
  pick("ccStatus", (v) => intInRange(v, 0x80, 0xff), (v) => (out.ccStatus = v));
  pick("cc", (v) => intInRange(v, 0, 127), (v) => (out.cc = v));
  pick("pbStatus", (v) => intInRange(v, 0x80, 0xff), (v) => (out.pbStatus = v));
  pick("PAIR_WINDOW_US", finiteNonNeg, (v) => (out.PAIR_WINDOW_US = v));
  pick("TIMER_GAP_MAX_US", finiteNonNeg, (v) => (out.TIMER_GAP_MAX_US = v));
  pick("WRAP_JUMP", finitePos, (v) => (out.WRAP_JUMP = v));
  pick("TIMER_MOD", finitePos, (v) => (out.TIMER_MOD = v));
  return out;
}

function unwrapDelta(cur, prev, mod) {
  let d = cur - prev;
  const half = mod >> 1;
  if (d > half) d -= mod;
  if (d < -half) d += mod;
  return d;
}

function markerKind(pbValue) {
  if (pbValue === 0) return "zero";
  if (pbValue === 16383) return "max";
  if (pbValue === 15744) return "mid";
  return null;
}

function markerAdd() {
  return 0;
}

function freshStats() {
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
  const TIMER_MOD = cfg.TIMER_MOD;

  const stats = freshStats();

  let hostOffset = 0;
  let lastHostMapped = null;

  let prevCcD2 = null;
  let tickAccum = 0;

  /** @type {{ ticks: number, hostTimeUs: number } | null} */
  let pending = null;

  let deviceTimer = 0;
  let lastPbValue = null;
  let lastPbHostUs = null;
  let lastPbTicks = 0;

  let prevPbDelta = null;
  let prevPbHostGap = null;
  let prevPbTickDelta = null;
  let prevPbTimed = false;

  let dropTaint = false;
  let dropTaintBad = false;

  function mapHost(raw) {
    let mapped = raw + hostOffset;
    if (lastHostMapped !== null && mapped < lastHostMapped) {
      hostOffset += lastHostMapped - mapped;
      mapped = lastHostMapped;
      stats.clockSteps++;
    } else {
      lastHostMapped = mapped;
    }
    return mapped;
  }

  function ccTicks(d2) {
    if (prevCcD2 === null) {
      prevCcD2 = d2;
      tickAccum = 0;
      return 0;
    }
    tickAccum += unwrapDelta(d2, prevCcD2, 128);
    prevCcD2 = d2;
    return tickAccum;
  }

  function makeSample(ticks, timer, hostTimeUs, untrusted) {
    stats.samples++;
    if (timer === null) stats.nullTimers++;
    const sample = { ticks, timer, hostTimeUs };
    if (untrusted) sample.untrusted = true;
    return sample;
  }

  /**
   * @param {number} pbValue
   * @param {number} hostUs
   * @param {number} ccTicksNow
   * @param {boolean} paired
   */
  function processPitchBend(pbValue, hostUs, ccTicksNow, paired) {
    let sampleUntrusted = false;

    if (lastPbValue === null) {
      lastPbValue = pbValue;
      lastPbHostUs = hostUs;
      lastPbTicks = ccTicksNow;
      if (paired) {
        dropTaint = false;
        dropTaintBad = false;
      }
      return { sampleUntrusted: false };
    }

    const hostGap = hostUs - lastPbHostUs;
    const tickDelta = ccTicksNow - lastPbTicks;
    let delta = unwrapDelta(pbValue, lastPbValue, TIMER_MOD);

    let add = 0;
    let untimed = false;
    const mk = markerKind(pbValue);

    if (mk !== null) {
      stats.markers++;
      add = markerAdd(pbValue);
      untimed = true;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      stats.untrustedTimers++;
      add = -1;
      untimed = true;
      sampleUntrusted = paired;
    } else if (delta === 0) {
      stats.timerErrors++;
      add = -1;
      untimed = true;
      sampleUntrusted = paired;
    } else if (dropTaint) {
      add = -1;
      untimed = true;
      if (dropTaintBad) sampleUntrusted = paired;
      dropTaint = false;
      dropTaintBad = false;
    } else {
      let useDelta = delta;
      let untrustedWrap = false;
      if (
        prevPbTimed &&
        Math.abs(tickDelta) >= 1 &&
        prevPbTickDelta !== null &&
        Math.abs(prevPbTickDelta) >= 1 &&
        prevPbDelta !== null &&
        Math.abs(prevPbDelta) >= 1 &&
        prevPbHostGap !== null &&
        Math.abs(prevPbDelta) > 0
      ) {
        const halfRangeUs =
          (TIMER_MOD * prevPbHostGap) / (2 * Math.abs(prevPbDelta));
        if (hostGap >= halfRangeUs) {
          const curCpt = Math.abs(delta) / Math.abs(tickDelta);
          const prevCpt =
            Math.abs(prevPbDelta) / Math.abs(prevPbTickDelta);
          if (curCpt <= prevCpt / cfg.WRAP_JUMP) {
            stats.untrustedTimers++;
            untrustedWrap = true;
          }
        }
      }
      if (untrustedWrap) {
        add = -1;
        untimed = true;
        sampleUntrusted = paired;
      } else {
        add = useDelta;
      }
    }

    deviceTimer += add;

    const timedMove =
      mk === null &&
      add !== -1 &&
      Math.abs(tickDelta) >= 1 &&
      Math.abs(add) >= 1;

    if (timedMove) {
      prevPbDelta = delta;
      prevPbHostGap = hostGap;
      prevPbTickDelta = tickDelta;
      prevPbTimed = true;
    } else if (add !== -1 && mk === null && Math.abs(add) >= 1) {
      prevPbDelta = delta;
      prevPbHostGap = hostGap;
      prevPbTickDelta = tickDelta;
      prevPbTimed = Math.abs(tickDelta) >= 1;
    } else {
      prevPbTimed = false;
    }

    lastPbValue = pbValue;
    lastPbHostUs = hostUs;
    lastPbTicks = ccTicksNow;

    if (!paired && untimed) {
      dropTaint = true;
      if (sampleUntrusted || (delta === 0 && mk === null)) {
        dropTaintBad = true;
      }
      if (hostGap > cfg.TIMER_GAP_MAX_US) dropTaintBad = true;
    }

    if (paired) {
      dropTaint = false;
      dropTaintBad = false;
    }

    return { sampleUntrusted: !!sampleUntrusted };
  }

  function releasePendingNull() {
    if (!pending) return null;
    const out = makeSample(pending.ticks, null, pending.hostTimeUs, false);
    pending = null;
    return out;
  }

  function validMsg(status, d1, d2) {
    if (!intInRange(status, 0, 255)) return false;
    if (!intInRange(d1, 0, 127)) return false;
    if (!intInRange(d2, 0, 127)) return false;
    return true;
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      try {
        if (!Number.isFinite(hostTimeUs)) {
          stats.malformed++;
          return null;
        }
        if (!validMsg(status, d1, d2)) {
          stats.malformed++;
          return null;
        }
        if (status !== cfg.ccStatus && status !== cfg.pbStatus) {
          stats.malformed++;
          return null;
        }

        const hostUs = mapHost(hostTimeUs);
        if (hostUs === null) {
          stats.malformed++;
          return null;
        }

        if (status === cfg.ccStatus) {
          if (d1 !== cfg.cc) {
            stats.malformed++;
            return null;
          }
          const ticks = ccTicks(d2);
          let released = null;
          if (pending) released = releasePendingNull();
          pending = { ticks, hostTimeUs: hostUs };
          return released;
        }

        const pbValue = d1 + 128 * d2;

        if (!pending) {
          stats.orphanPitchBends++;
          processPitchBend(pbValue, hostUs, lastPbTicks, false);
          return null;
        }

        const gap = hostUs - pending.hostTimeUs;
        if (gap > cfg.PAIR_WINDOW_US) {
          stats.orphanPitchBends++;
          const released = releasePendingNull();
          processPitchBend(pbValue, hostUs, lastPbTicks, false);
          return released;
        }

        const pTicks = pending.ticks;
        const pHost = pending.hostTimeUs;
        pending = null;
        const { sampleUntrusted } = processPitchBend(
          pbValue,
          hostUs,
          pTicks,
          true
        );
        return makeSample(pTicks, deviceTimer, pHost, sampleUntrusted);
      } catch {
        stats.malformed++;
        return null;
      }
    },

    flush(hostTimeUs) {
      try {
        if (!Number.isFinite(hostTimeUs)) {
          stats.malformed++;
          return null;
        }
        if (!pending) return null;
        const hostUs = mapHost(hostTimeUs);
        if (hostUs === null) {
          stats.malformed++;
          return null;
        }
        if (hostUs - pending.hostTimeUs <= cfg.PAIR_WINDOW_US) return null;
        return releasePendingNull();
      } catch {
        stats.malformed++;
        return null;
      }
    },

    pending() {
      return pending !== null;
    },

    now(hostTimeUs) {
      if (!Number.isFinite(hostTimeUs)) return null;
      return mapHost(hostTimeUs);
    },

    stats() {
      return { ...stats };
    },
  };
}
