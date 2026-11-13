const TS_RANGE = 16384;
const OVERFLOW_DELTA = 16383;

const DEFAULTS = Object.freeze({
  ccStatus: 0xb0,
  cc: 6,
  pbStatus: 0xe0,
  PAIR_WINDOW_US: 2000,
  TIMER_GAP_MAX_US: 20000,
  WRAP_JUMP: 1.8,
  TIMER_COUNTS_PER_US: 2.8224,
});

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isIntIn(v, lo, hi) {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

const VALIDATORS = {
  ccStatus: (v) => isIntIn(v, 0x80, 0xff),
  cc: (v) => isIntIn(v, 0, 127),
  pbStatus: (v) => isIntIn(v, 0x80, 0xff),
  PAIR_WINDOW_US: (v) => isFiniteNumber(v) && v >= 0,
  TIMER_GAP_MAX_US: (v) => isFiniteNumber(v) && v >= 0,
  WRAP_JUMP: (v) => isFiniteNumber(v) && v > 0,
  TIMER_COUNTS_PER_US: (v) => isFiniteNumber(v) && v > 0,
};

function readConfig(config) {
  const out = { ...DEFAULTS };
  try {
    if (typeof config !== 'object' || config === null || Array.isArray(config)) return out;
    if (Object.prototype.toString.call(config) !== '[object Object]') return out;
    const read = {};
    for (const key of Object.keys(VALIDATORS)) {
      const v = config[key];
      if (VALIDATORS[key](v)) read[key] = v;
    }
    return Object.assign(out, read);
  } catch {
    return { ...DEFAULTS };
  }
}

export function createDecoder(config) {
  const cfg = readConfig(config);
  const halfWrapUs = TS_RANGE / cfg.TIMER_COUNTS_PER_US / 2;

  const counts = {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0,
  };

  let lastRaw = null;
  let lastClock = 0;
  let offset = 0;

  let lastCc = null;
  let ticks = 0;
  let pending = null;

  let lastPb = null;
  let lastPbTime = 0;
  let lastPbTicks = 0;
  let timer = 0;
  let prevTimed = false;
  let prevDelta = 0;
  let prevMoved = 0;
  let taint = false;
  let taintUntrusted = false;

  function clock(raw) {
    let t;
    if (lastRaw !== null && raw < lastRaw) {
      counts.clockSteps++;
      offset = lastClock - raw;
      t = lastClock;
    } else {
      t = raw + offset;
    }
    lastRaw = raw;
    lastClock = t;
    return t;
  }

  function emit(cc, timerValue, untrusted) {
    counts.samples++;
    if (timerValue === null) {
      counts.nullTimers++;
      return { ticks: cc.ticks, timer: null, hostTimeUs: cc.t };
    }
    const sample = { ticks: cc.ticks, timer: timerValue, hostTimeUs: cc.t };
    if (untrusted) sample.untrusted = true;
    return sample;
  }

  // Moves the device clock on by one pitch bend; returns whether its sample is untrusted.
  function advanceTimer(value, t, paired) {
    if (lastPb === null) {
      lastPb = value;
      lastPbTime = t;
      lastPbTicks = ticks;
      prevTimed = false;
      return false;
    }

    const delta = (value - lastPb + TS_RANGE) % TS_RANGE;
    const gap = t - lastPbTime;
    const moved = ticks - lastPbTicks;
    let add;
    let timed = false;
    let untrusted = false;

    if (delta === OVERFLOW_DELTA) {
      counts.markers++;
      add = OVERFLOW_DELTA;
    } else if (gap > cfg.TIMER_GAP_MAX_US) {
      counts.untrustedTimers++;
      add = -1;
      untrusted = true;
    } else if (delta === 0) {
      counts.timerErrors++;
      add = -1;
      untrusted = true;
    } else if (paired && taint) {
      add = -1;
      untrusted = taintUntrusted;
    } else if (
      moved !== 0 &&
      prevTimed &&
      prevMoved !== 0 &&
      gap >= halfWrapUs &&
      (prevDelta * Math.abs(moved)) / (delta * Math.abs(prevMoved)) >= cfg.WRAP_JUMP
    ) {
      counts.untrustedTimers++;
      add = -1;
      untrusted = true;
    } else {
      add = delta;
      timed = true;
    }

    timer += add;

    if (paired) {
      taint = false;
      taintUntrusted = false;
    } else if (!timed) {
      taint = true;
      if (untrusted) taintUntrusted = true;
    }

    lastPb = value;
    lastPbTime = t;
    lastPbTicks = ticks;
    prevTimed = timed;
    prevDelta = delta;
    prevMoved = moved;
    return untrusted;
  }

  function feedCc(d2, t) {
    if (lastCc === null) {
      ticks = 0;
    } else {
      let d = (d2 - lastCc) & 127;
      if (d >= 64) d -= 128;
      ticks += d;
    }
    lastCc = d2;
    const out = pending !== null ? emit(pending, null, false) : null;
    pending = { ticks, t };
    return out;
  }

  function feedPb(value, t) {
    let out = null;
    let paired = false;
    if (pending !== null) {
      if (t - pending.t <= cfg.PAIR_WINDOW_US) {
        paired = true;
      } else {
        out = emit(pending, null, false);
        pending = null;
      }
    }
    if (!paired) counts.orphanPitchBends++;
    const untrusted = advanceTimer(value, t, paired);
    if (paired) {
      out = emit(pending, timer, untrusted);
      pending = null;
    }
    return out;
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      try {
        if (
          !isIntIn(status, 0, 255) ||
          !isIntIn(d1, 0, 127) ||
          !isIntIn(d2, 0, 127) ||
          !isFiniteNumber(hostTimeUs)
        ) {
          counts.malformed++;
          return null;
        }
        let isCc;
        if (status === cfg.ccStatus && d1 === cfg.cc) isCc = true;
        else if (status === cfg.pbStatus) isCc = false;
        else {
          counts.malformed++;
          return null;
        }
        const t = clock(hostTimeUs);
        return isCc ? feedCc(d2, t) : feedPb(d1 + 128 * d2, t);
      } catch {
        return null;
      }
    },

    flush(hostTimeUs) {
      try {
        if (!isFiniteNumber(hostTimeUs)) {
          counts.malformed++;
          return null;
        }
        const t = clock(hostTimeUs);
        if (pending !== null && t - pending.t > cfg.PAIR_WINDOW_US) {
          const out = emit(pending, null, false);
          pending = null;
          return out;
        }
        return null;
      } catch {
        return null;
      }
    },

    pending() {
      return pending !== null;
    },

    now(hostTimeUs) {
      try {
        if (!isFiniteNumber(hostTimeUs)) return null;
        return clock(hostTimeUs);
      } catch {
        return null;
      }
    },

    stats() {
      return { ...counts };
    },
  };
}
