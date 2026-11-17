I'll read the capture format and the message stream, then infer the platter encoding and write the decoder in the reply only.The capture is almost entirely one control-change and one pitch-bend stream. I’ll measure how those values step, wrap, and stall so the timer rules match the device.The platter’s control change is a 7-bit position and its pitch bend is a 14-bit clock. Markers are the two countdown steps that carry no elapsed time.

```javascript
export function createDecoder(config) {
  const cfg = readConfig(config);

  const TIMER_MODULUS = 16384;
  const TIMER_HZ = 2822400;
  const HALF_RANGE_US = (TIMER_MODULUS / TIMER_HZ) * 1e6 / 2;

  let ticks = 0;
  let hasCc = false;
  let prevCc = 0;
  let pending = null;

  let timer = 0;
  let hasPb = false;
  let prevPb = 0;
  let prevPbTime = 0;
  let ticksAtPb = 0;
  let prevRate = null;

  let tainted = false;
  let taintSevere = false;

  let timeOffset = 0;
  let hasTime = false;
  let lastRaw = 0;

  let samples = 0;
  let orphanPitchBends = 0;
  let nullTimers = 0;
  let markers = 0;
  let timerErrors = 0;
  let untrustedTimers = 0;
  let malformed = 0;
  let clockSteps = 0;

  function isFiniteNum(x) {
    return typeof x === "number" && Number.isFinite(x);
  }

  function isInt(x, lo, hi) {
    return typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
  }

  function adjust(t) {
    if (!hasTime) {
      hasTime = true;
      lastRaw = t;
      return t;
    }
    if (t < lastRaw) {
      timeOffset += lastRaw - t;
      clockSteps += 1;
    }
    lastRaw = t;
    return t + timeOffset;
  }

  function emit(tickCount, timerValue, hostTimeUs, untrusted) {
    const sample = { ticks: tickCount, timer: timerValue, hostTimeUs };
    if (untrusted) sample.untrusted = true;
    samples += 1;
    if (timerValue === null) nullTimers += 1;
    return sample;
  }

  function onCc(value, time) {
    if (!hasCc) {
      hasCc = true;
      prevCc = value;
      ticks = 0;
    } else {
      let delta = value - prevCc;
      if (delta < 0) delta += 128;
      if (delta >= 64) delta -= 128;
      ticks += delta;
      prevCc = value;
    }
    let released = null;
    if (pending) {
      released = emit(pending.ticks, null, pending.hostTimeUs, false);
      pending = null;
    }
    pending = { ticks, hostTimeUs: time };
    return released;
  }

  function classify(value, time, paired) {
    if (!hasPb) {
      hasPb = true;
      prevPb = value;
      prevPbTime = time;
      ticksAtPb = ticks;
      prevRate = null;
      if (paired) {
        tainted = false;
        taintSevere = false;
      }
      return false;
    }

    const raw = value - prevPb;
    const unsigned = raw < 0 ? raw + TIMER_MODULUS : raw;
    const gap = time - prevPbTime;
    const moved = ticks - ticksAtPb;
    const absMove = moved < 0 ? -moved : moved;
    const isMarker = unsigned === TIMER_MODULUS - 1 || unsigned === TIMER_MODULUS - 2;

    let kind;
    let add;
    let untrusted = false;

    if (isMarker) {
      kind = "marker";
      add = 0;
      markers += 1;
    } else if (gap > cfg.gapMax) {
      kind = "untrusted";
      add = -1;
      untrustedTimers += 1;
      untrusted = true;
    } else if (unsigned === 0) {
      kind = "unwrap";
      add = -1;
      timerErrors += 1;
      untrusted = true;
    } else if (paired && tainted) {
      kind = "taint";
      add = -1;
      if (taintSevere) untrusted = true;
    } else if (
      prevRate !== null &&
      absMove >= 1 &&
      gap >= HALF_RANGE_US &&
      (unsigned / absMove) * cfg.wrapJump <= prevRate
    ) {
      kind = "untrusted";
      add = -1;
      untrustedTimers += 1;
      untrusted = true;
    } else {
      kind = "timed";
      add = unsigned;
    }

    timer += add;

    if (kind === "timed" && absMove >= 1) prevRate = unsigned / absMove;
    else prevRate = null;

    prevPb = value;
    prevPbTime = time;
    ticksAtPb = ticks;

    if (!paired) {
      if (kind === "marker") tainted = true;
      else if (kind === "untrusted" || kind === "unwrap") {
        tainted = true;
        taintSevere = true;
      }
    } else {
      tainted = false;
      taintSevere = false;
    }

    return paired && untrusted;
  }

  function onPb(d1, d2, time) {
    const value = d1 + 128 * d2;
    let paired = false;
    let released = null;
    if (pending) {
      const age = time - pending.hostTimeUs;
      if (age <= cfg.pairWindow) {
        paired = true;
      } else {
        released = emit(pending.ticks, null, pending.hostTimeUs, false);
        pending = null;
        orphanPitchBends += 1;
      }
    } else {
      orphanPitchBends += 1;
    }

    const untrusted = classify(value, time, paired);
    if (paired) {
      const sample = emit(pending.ticks, timer, pending.hostTimeUs, untrusted);
      pending = null;
      return sample;
    }
    return released;
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      try {
        if (!isInt(status, 0, 255) || !isInt(d1, 0, 127) || !isInt(d2, 0, 127) || !isFiniteNum(hostTimeUs)) {
          malformed += 1;
          return null;
        }
        if (status === cfg.ccStatus) {
          if (d1 !== cfg.cc) {
            malformed += 1;
            return null;
          }
          return onCc(d2, adjust(hostTimeUs));
        }
        if (status === cfg.pbStatus) return onPb(d1, d2, adjust(hostTimeUs));
        malformed += 1;
        return null;
      } catch (e) {
        return null;
      }
    },

    flush(hostTimeUs) {
      try {
        if (!isFiniteNum(hostTimeUs)) {
          malformed += 1;
          return null;
        }
        const time = adjust(hostTimeUs);
        if (pending && time - pending.hostTimeUs > cfg.pairWindow) {
          const sample = emit(pending.ticks, null, pending.hostTimeUs, false);
          pending = null;
          return sample;
        }
        return null;
      } catch (e) {
        return null;
      }
    },

    pending() {
      try {
        return pending !== null;
      } catch (e) {
        return false;
      }
    },

    now(hostTimeUs) {
      try {
        if (!isFiniteNum(hostTimeUs)) return null;
        return adjust(hostTimeUs);
      } catch (e) {
        return null;
      }
    },

    stats() {
      return {
        samples,
        orphanPitchBends,
        nullTimers,
        markers,
        timerErrors,
        untrustedTimers,
        malformed,
        clockSteps,
      };
    },
  };
}

function readConfig(config) {
  const defaults = () => ({
    ccStatus: 0xb0,
    cc: 6,
    pbStatus: 0xe0,
    pairWindow: 2000,
    gapMax: 20000,
    wrapJump: 1.8,
  });
  try {
    if (config === null || typeof config !== "object" || Array.isArray(config)) return defaults();
    const ccStatus = config.ccStatus;
    const cc = config.cc;
    const pbStatus = config.pbStatus;
    const pairWindow = config.PAIR_WINDOW_US;
    const gapMax = config.TIMER_GAP_MAX_US;
    const wrapJump = config.WRAP_JUMP;
    const out = defaults();
    if (typeof ccStatus === "number" && Number.isInteger(ccStatus) && ccStatus >= 0x80 && ccStatus <= 0xff) {
      out.ccStatus = ccStatus;
    }
    if (typeof cc === "number" && Number.isInteger(cc) && cc >= 0 && cc <= 127) out.cc = cc;
    if (typeof pbStatus === "number" && Number.isInteger(pbStatus) && pbStatus >= 0x80 && pbStatus <= 0xff) {
      out.pbStatus = pbStatus;
    }
    if (typeof pairWindow === "number" && Number.isFinite(pairWindow) && pairWindow >= 0) out.pairWindow = pairWindow;
    if (typeof gapMax === "number" && Number.isFinite(gapMax) && gapMax >= 0) out.gapMax = gapMax;
    if (typeof wrapJump === "number" && Number.isFinite(wrapJump) && wrapJump > 0) out.wrapJump = wrapJump;
    return out;
  } catch (e) {
    return defaults();
  }
}
```

The platter reports on MIDI channel 1 as a pair. Control change `0xB0`, controller 6, carries position in the second data byte: a 7-bit counter, modulo 128. It increases when the platter turns forward and decreases when it turns backward. Cumulative ticks are the signed steps of that counter, with a step of 64 through 127 read as negative. The first change is tick 0.

Pitch bend `0xE0` carries time. The 14-bit value is `d1 + 128 * d2` (0 through 16383) and wraps modulo 16384. While the platter is moving fast enough for one interval to fit in that field, the value is a free-running clock at 2,822,400 Hz, which is 44,100 × 64. One full cycle is 16384 / 2822400 seconds, about 5805 µs, so half a cycle is about 2902.5 µs. Elapsed time is the forward difference across that modulus.

When the device does not have a usable capture of that clock, it instead walks the last timestamp down by 1 count, or occasionally by 2, including across the 14-bit wrap (unsigned steps 16383 and 16382). Those two steps are markers. They mean no elapsed counts, so the running timer adds 0, and the new raw value is still the base for the next difference. The same pattern covers the long slow turns, the stopped platter, and the reports that follow an interval the 14-bit field cannot hold. Note on `0x90` and note off `0x80` for note 0 are touch edges, not position or time.