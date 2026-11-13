const DEFAULT_CC_STATUS = 0xb0;
const DEFAULT_PB_STATUS = 0xe0;
const DEFAULT_CC = 6;
const DEFAULT_PAIR_WINDOW_US = 2000;
const DEFAULT_TIMER_GAP_MAX_US = 20000;
const DEFAULT_WRAP_JUMP = 1.8;
const TIMER_MOD = 16384;
const TICK_MOD = 128;

const MARKER_VALUES = new Set([0, 64, 127, 8192, 15744, 16383]);

function isMarker(v) {
  return MARKER_VALUES.has(v);
}

function markerAdd(v) {
  if (v === 15744) return 640;
  if (v === 16383) return 1;
  return v;
}

function isPlainObject(v) {
  return (
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.prototype.toString.call(v) === '[object Object]'
  );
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

  const readInt = (key, min, max) => {
    try {
      const v = config[key];
      if (
        typeof v === 'number' &&
        Number.isFinite(v) &&
        v === Math.trunc(v) &&
        v >= min &&
        v <= max
      ) return v;
    } catch (_) {}
    return undefined;
  };

  const readFinite = (key, min) => {
    try {
      const v = config[key];
      if (typeof v === 'number' && Number.isFinite(v) && v >= min) return v;
    } catch (_) {}
    return undefined;
  };

  const cs = readInt('ccStatus', 0x80, 0xff);
  if (cs !== undefined) out.ccStatus = cs;
  const cc = readInt('cc', 0, 127);
  if (cc !== undefined) out.cc = cc;
  const ps = readInt('pbStatus', 0x80, 0xff);
  if (ps !== undefined) out.pbStatus = ps;
  const pw = readFinite('PAIR_WINDOW_US', 0);
  if (pw !== undefined) out.PAIR_WINDOW_US = pw;
  const tg = readFinite('TIMER_GAP_MAX_US', 0);
  if (tg !== undefined) out.TIMER_GAP_MAX_US = tg;
  const wj = readFinite('WRAP_JUMP', 0);
  if (wj !== undefined && wj > 0) out.WRAP_JUMP = wj;

  return out;
}

function isByte(n) {
  return typeof n === 'number' && n === Math.trunc(n) && n >= 0 && n <= 255;
}

function isData(n) {
  return typeof n === 'number' && n === Math.trunc(n) && n >= 0 && n <= 127;
}

function pbValue(d1, d2) {
  return d1 + d2 * 128;
}

function ringDelta(prev, cur, mod) {
  let d = cur - prev;
  if (d < 0) d += mod;
  if (d > mod >> 1) d = mod - d;
  return d;
}

function tickDelta(prev, cur) {
  let d = cur - prev;
  while (d < -(TICK_MOD >> 1)) d += TICK_MOD;
  while (d > TICK_MOD >> 1) d -= TICK_MOD;
  return d;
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

  let hostOffset = 0;
  let lastInputHost = null;

  let ticks = 0;
  let lastCcRaw = null;
  let pending = null;

  let havePb = false;
  let timer = 0;
  let lastPbVal = 0;
  let lastPbHost = 0;

  let lastPairedTicks = 0;
  let taint = false;
  let taintBad = false;

  let prevPbTimed = false;
  let prevPbDelta = 0;
  let prevPbTickMove = 0;
  let prevPbHostGap = 0;

  function copyStats() {
    return { ...stats };
  }

  function adjustHost(hostTimeUs) {
    if (typeof hostTimeUs !== 'number' || !Number.isFinite(hostTimeUs)) {
      return null;
    }
    if (lastInputHost === null) {
      lastInputHost = hostTimeUs;
      return hostTimeUs;
    }
    if (hostTimeUs < lastInputHost) {
      hostOffset += lastInputHost - hostTimeUs;
      stats.clockSteps++;
    }
    lastInputHost = hostTimeUs;
    return hostTimeUs + hostOffset;
  }

  function makeSample(t, tm, host, untrusted) {
    stats.samples++;
    if (tm === null) stats.nullTimers++;
    const s = { ticks: t, timer: tm, hostTimeUs: host };
    if (untrusted) s.untrusted = true;
    return s;
  }

  function releasePendingNull() {
    if (!pending) return null;
    const s = makeSample(pending.ticks, null, pending.hostTimeUs, false);
    pending = null;
    return s;
  }

  function advancePitchBend(pbVal, host) {
    if (!havePb) {
      havePb = true;
      lastPbVal = pbVal;
      lastPbHost = host;
      return { untimed: false, badUntimed: false, pairedUntrusted: false };
    }

    const hostGap = host - lastPbHost;
    const ring = ringDelta(lastPbVal, pbVal, TIMER_MOD);
    const tickMove = Math.abs(ticks - lastPairedTicks);

    let untimed = false;
    let badUntimed = false;
    let pairedUntrusted = false;
    let add = 0;

    if (isMarker(pbVal)) {
      stats.markers++;
      add = markerAdd(pbVal);
      untimed = true;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      stats.untrustedTimers++;
      untimed = true;
      badUntimed = true;
      pairedUntrusted = true;
      add = -1;
    } else if (ring === 0) {
      stats.timerErrors++;
      untimed = true;
      badUntimed = true;
      pairedUntrusted = true;
      add = -1;
    } else if (taint) {
      untimed = true;
      if (taintBad) pairedUntrusted = true;
      add = -1;
    } else if (
      tickMove >= 1 &&
      prevPbTimed &&
      prevPbDelta > 0 &&
      prevPbTickMove >= 1 &&
      hostGap >= (prevPbHostGap * TIMER_MOD) / (2 * prevPbDelta)
    ) {
      const countsPerTick = ring / tickMove;
      const prevRate = prevPbDelta / prevPbTickMove;
      if (countsPerTick <= prevRate / cfg.WRAP_JUMP) {
        stats.untrustedTimers++;
        untimed = true;
        badUntimed = true;
        pairedUntrusted = true;
        add = -1;
      } else {
        add = ring;
      }
    } else {
      add = ring;
    }

    if (add === -1) {
      timer += -1;
    } else if (add > 0) {
      timer += add;
    }

    const timed = !untimed && add > 0;
    prevPbTimed = timed;
    prevPbDelta = timed ? ring : 0;
    prevPbTickMove = timed ? tickMove : 0;
    prevPbHostGap = hostGap;

    lastPbVal = pbVal;
    lastPbHost = host;

    return { untimed, badUntimed, pairedUntrusted };
  }

  function noteOrphanDrop(meta) {
    stats.orphanPitchBends++;
    if (meta.untimed) {
      taint = true;
      if (meta.badUntimed) taintBad = true;
    }
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      if (
        !isByte(status) ||
        !isData(d1) ||
        !isData(d2) ||
        typeof hostTimeUs !== 'number' ||
        !Number.isFinite(hostTimeUs)
      ) {
        stats.malformed++;
        return null;
      }

      const isCc = status === cfg.ccStatus && d1 === cfg.cc;
      const isPb = status === cfg.pbStatus;
      if (!isCc && !isPb) {
        stats.malformed++;
        return null;
      }

      if (isCc) {
        const host = adjustHost(hostTimeUs);
        let out = null;

        if (pending) out = releasePendingNull();

        if (lastCcRaw === null) {
          ticks = 0;
          lastCcRaw = d2;
        } else {
          ticks += tickDelta(lastCcRaw, d2);
          lastCcRaw = d2;
        }

        pending = { ticks, hostTimeUs: host };
        return out;
      }

      const host = adjustHost(hostTimeUs);
      const val = pbValue(d1, d2);
      const meta = advancePitchBend(val, host);

      if (!pending) {
        noteOrphanDrop(meta);
        return null;
      }

      const gap = host - pending.hostTimeUs;
      if (gap > cfg.PAIR_WINDOW_US) {
        noteOrphanDrop(meta);
        return releasePendingNull();
      }

      const sample = makeSample(
        pending.ticks,
        timer,
        pending.hostTimeUs,
        meta.pairedUntrusted
      );
      lastPairedTicks = pending.ticks;
      taint = false;
      taintBad = false;
      pending = null;
      return sample;
    },

    flush(hostTimeUs) {
      if (typeof hostTimeUs !== 'number' || !Number.isFinite(hostTimeUs)) {
        stats.malformed++;
        return null;
      }
      const host = adjustHost(hostTimeUs);
      if (!pending) return null;
      if (host - pending.hostTimeUs > cfg.PAIR_WINDOW_US) {
        return releasePendingNull();
      }
      return null;
    },

    pending() {
      return pending !== null;
    },

    now(hostTimeUs) {
      if (typeof hostTimeUs !== 'number' || !Number.isFinite(hostTimeUs)) {
        return null;
      }
      return adjustHost(hostTimeUs);
    },

    stats() {
      return copyStats();
    },
  };
}
