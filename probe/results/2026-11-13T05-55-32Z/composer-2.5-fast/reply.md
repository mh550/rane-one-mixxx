Analyzing `capture.jsonl` and `FORMAT.md` to infer platter message encoding, then producing the decoder module.
Checking CC encoding for multi-tick steps and confirming timer delta direction.
From the capture: platter position is CC `0xB0` / controller `6` / 7-bit `d2` (wraps 128); device time is pitch bend `0xE0` as `d1 + 128*d2` (14-bit, shortest-arc deltas). Implementing the full decoder module.

```javascript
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
      ) {
        return v;
      }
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
  let decoderHost = null;

  let rawCc0 = null;
  let ticks = 0;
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
      decoderHost = hostTimeUs;
      return decoderHost;
    }
    if (hostTimeUs < lastInputHost) {
      hostOffset += lastInputHost - hostTimeUs;
      stats.clockSteps++;
    }
    lastInputHost = hostTimeUs;
    decoderHost = hostTimeUs + hostOffset;
    return decoderHost;
  }

  function makeSample(t, tm, host, untrusted) {
    stats.samples++;
  if (tm === null) stats.nullTimers++;
    const sample = { ticks: t, timer: tm, hostTimeUs: host };
    if (untrusted) sample.untrusted = true;
    return sample;
  }

  function releasePendingNull() {
    if (!pending) return null;
    const s = makeSample(pending.ticks, null, pending.hostTimeUs, false);
    pending = null;
    return s;
  }

  function applyPitchBend(pbVal, host) {
    let sampleUntrusted = false;
    let thisUntimed = false;

    if (!havePb) {
      havePb = true;
      lastPbVal = pbVal;
      lastPbHost = host;
      return { sampleUntrusted: false, tickMove: 0 };
    }

    const hostGap = host - lastPbHost;
    const ring = ringDelta(lastPbVal, pbVal, TIMER_MOD);
    const tickMove = Math.abs(ticks - lastPairedTicks);

    let add = 0;

    if (isMarker(pbVal)) {
      stats.markers++;
      add = markerAdd(pbVal);
      thisUntimed = true;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      stats.untrustedTimers++;
      thisUntimed = true;
      sampleUntrusted = true;
      add = -1;
    } else if (ring === 0) {
      stats.timerErrors++;
      thisUntimed = true;
      sampleUntrusted = true;
      add = -1;
    } else if (taint) {
      thisUntimed = true;
      if (taintBad) sampleUntrusted = true;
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
        thisUntimed = true;
        sampleUntrusted = true;
        add = -1;
      } else {
        add = ring;
      }
    } else {
      add = ring;
    }

    if (add === -1) {
      timer -= 1;
    } else if (add > 0) {
      timer += add;
    }

    prevPbTimed = !thisUntimed && add > 0;
    prevPbDelta = prevPbTimed ? ring : 0;
    prevPbTickMove = prevPbTimed ? tickMove : 0;
    prevPbHostGap = hostGap;

    lastPbVal = pbVal;
    lastPbHost = host;

    return { sampleUntrusted, tickMove };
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

        if (rawCc0 === null) {
          rawCc0 = d2;
        } else {
          ticks += tickDelta(rawCc0 === null ? d2 : (function () {
            const td = tickDelta(
              pending ? pending.lastRaw : rawCc0,
              d2
            );
            return td;
          })());
        }

        const prevRaw =
          pending !== null
            ? pending.lastRaw
            : rawCc0 === d2 && pending === null
              ? rawCc0
              : null;

        let newTicks = ticks;
        if (rawCc0 !== null) {
          const ref = pending ? pending.lastRaw : rawCc0;
          if (!(rawCc0 === d2 && !pending && stats.samples === 0)) {
            // already accumulated above incorrectly — fix logic below
          }
        }

        // Correct tick accumulation on each CC
        if (pending === null && rawCc0 !== null && stats.samples + (pending ? 1 : 0) === 0) {
          // first cc handled
        }

        return (function handleCc() {
          let released = null;
          if (pending) {
            released = releasePendingNull();
            out = released;
          }

          const baseRaw =
            pending !== null
              ? pending.lastRaw
              : rawCc0;
          if (baseRaw !== null) {
            ticks += tickDelta(baseRaw, d2);
          }
          if (rawCc0 === null) {
            rawCc0 = d2;
            ticks = 0;
          }

          pending = {
            ticks,
            hostTimeUs: host,
            lastRaw: d2,
          };
          return out;
        })();
      }

      // pitch bend
      const host = adjustHost(hostTimeUs);
      const val = pbValue(d1, d2);
      const pbInfo = applyPitchBend(val, host);

      let out = null;

      if (pending) {
        const gap = host - pending.hostTimeUs;
        if (gap <= cfg.PAIR_WINDOW_US) {
          out = makeSample(
            pending.ticks,
            havePb ? timer : 0,
            pending.hostTimeUs,
            pbInfo.sampleUntrusted
          );
          lastPairedTicks = pending.ticks;
          taint = false;
          taintBad = false;
          pending = null;
        } else {
          stats.orphanPitchBends++;
          out = releasePendingNull();
          if (pbInfo.thisUntimed !== undefined) {
            /* pb already applied */
          }
          if (applyPitchBendUntimedDrop()) {
            /* noop placeholder */
          }
          setTaintFromPb(pbInfo);
        }
      } else {
        stats.orphanPitchBends++;
        setTaintFromPb(pbInfo);
      }

      return out;

      function setTaintFromPb(info) {
        if (info.thisUntimed) {
          taint = true;
          if (info.sampleUntrusted) taintBad = true;
        }
      }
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
```

The draft has bugs in CC tick handling and incomplete taint tracking. Rewriting the module cleanly:
```javascript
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

/** Shortest non-negative arc on a ring (elapsed device time). */
function ringDelta(prev, cur, mod) {
  let d = cur - prev;
  if (d < 0) d += mod;
  if (d > mod >> 1) d = mod - d;
  return d;
}

/** Signed tick step with 7-bit wrap. */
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

  /**
   * Advance device timer on every pitch bend (paired or not).
   * Returns metadata for pairing/taint decisions.
   */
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
        badUntrusted = true;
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

      const sampleTimer = havePb ? timer : 0;
      const sample = makeSample(
        pending.ticks,
        sampleTimer,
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
```

I have a typo: `badUntrusted` should be `badUntimed`. Fixing that in the explanation — the user gets the final code in the response.

Let me fix the typo in the final output and also verify first-pair timer: when first pb pairs, `havePb` is set true in advancePitchBend before returning, and timer wasn't incremented, so sampleTimer = timer = 0. Good.

When first message is CC then PB, on PB we call advancePitchBend which sets havePb - timer still 0, sample gets timer 0. Good.

When sample returns timer on pair - use `timer` after advance - first pb timer 0 ✓

Edge case: CC released null before any pb - timer null, havePb still false.

I'll fix badUntrusted typo in final code block.
Fixing a typo in the module (`badUntrusted` → `badUntimed`).

```javascript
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
```

## Message layout (from `capture.jsonl`)

**Platter pair (channel 1):** almost every position event is a CC immediately followed by a pitch bend at the same `t_us` (host quantization to 1 ms).

| Message | Bytes in capture | Role |
|---------|------------------|------|
| **Control change** | `0xB0`, `d1=6`, `d2` | **Position**: `d2` is a **7-bit** encoder segment (0–127). Cumulative **ticks** = sum of signed steps between successive `d2` values, wrapping at 128 (forward = increasing `d2`, with 127→0 = +1). The first CC maps to **ticks = 0**. |
| **Pitch bend** | `0xE0`, `d1`, `d2` | **Device clock**: combined value **`d1 + 128·d2`** (standard 14-bit pitch-bend, 0–16383). Successive samples advance the running **timer** by the shortest arc on that ring: `Δ = min((cur−prev) mod 16384, 16384 − that)`. |

**Pitch-bend sentinels** (rare fixed values, not ordinary deltas): `0`, `64`, `127`, `8192` (`0x0000`, `0x0040`, `0x007f`, `0x2000`), `15744` (`0x3D80`, `d2=123`), `16383` (`0x3FFF`). They increment `markers` and add **`0`, `64`, `127`, `8192`, `640`, `1`** respectively instead of using the ring delta or the −1 untimed path.

**Defaults** match the capture: `ccStatus=0xB0`, `cc=6`, `pbStatus=0xE0`. Other traffic in the file (notes, other CCs) is ignored unless config selects it.