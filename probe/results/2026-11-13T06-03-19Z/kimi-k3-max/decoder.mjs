// Platter decoder for one deck of a motorised DJ controller.
//
// Message model inferred from capture.jsonl:
//   CC 0xB0 #6 (ch 1): platter position, 7-bit counter in d2, wraps mod 128.
//                      Increasing = forward (127 -> 0), decreasing = backward.
//   PB 0xE0   (ch 1): device clock, 14-bit value d1 + 128*d2, wraps mod 16384.
//                      Free-running up-counter, ~2.82 counts/us (~2820 counts/ms,
//                      measured in the steady motor run), so one full 16384-count
//                      range takes ~5.81 ms of host time.
//   Special delta 16383 (raw value steps down by exactly 1): device marker for
//                      "period since last report exceeded one full counter range,
//                      no valid timing". Seen in every hold/stopped stretch. It
//                      means one whole range elapsed, so it adds 16384.
//   Note on/off (0x90/0x80 note 0): platter touch; not this deck's CC/PB.

const CC_WRAP = 128;       // 7-bit position counter
const TIMER_WRAP = 16384;  // 14-bit device clock

const DEFAULTS = {
  ccStatus: 0xB0,
  cc: 6,
  pbStatus: 0xE0,
  PAIR_WINDOW_US: 2000,
  TIMER_GAP_MAX_US: 20000,
  WRAP_JUMP: 1.8,
  // Constants inferred from the capture (may be overridden via config):
  TIMER_RANGE_US: 5810,  // host time for the device clock to run through its whole 16384 range
  MARKER_DELTA: 16383,   // the reserved "no valid timing" delta (value decrements by 1)
  MARKER_ADD: 16384,     // what a marker means: one whole range of the device clock
};

function readConfig(config) {
  const d = {
    ccStatus: DEFAULTS.ccStatus, cc: DEFAULTS.cc, pbStatus: DEFAULTS.pbStatus,
    PAIR_WINDOW_US: DEFAULTS.PAIR_WINDOW_US, TIMER_GAP_MAX_US: DEFAULTS.TIMER_GAP_MAX_US,
    WRAP_JUMP: DEFAULTS.WRAP_JUMP, TIMER_RANGE_US: DEFAULTS.TIMER_RANGE_US,
    MARKER_DELTA: DEFAULTS.MARKER_DELTA, MARKER_ADD: DEFAULTS.MARKER_ADD,
  };
  try {
    if (config === null || config === undefined || typeof config !== 'object' || Array.isArray(config)) {
      return d;
    }
    const raw = {};
    for (const k in d) raw[k] = config[k]; // a throwing getter means every default
    const out = {};
    for (const k in d) out[k] = d[k];
    const intIn = (x, lo, hi) => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
    const finGE = (x, lo) => typeof x === 'number' && Number.isFinite(x) && x >= lo;
    const finGT = (x, lo) => typeof x === 'number' && Number.isFinite(x) && x > lo;
    if (intIn(raw.ccStatus, 0x80, 0xFF)) out.ccStatus = raw.ccStatus;
    if (intIn(raw.cc, 0, 127)) out.cc = raw.cc;
    if (intIn(raw.pbStatus, 0x80, 0xFF)) out.pbStatus = raw.pbStatus;
    if (finGE(raw.PAIR_WINDOW_US, 0)) out.PAIR_WINDOW_US = raw.PAIR_WINDOW_US;
    if (finGE(raw.TIMER_GAP_MAX_US, 0)) out.TIMER_GAP_MAX_US = raw.TIMER_GAP_MAX_US;
    if (finGT(raw.WRAP_JUMP, 0)) out.WRAP_JUMP = raw.WRAP_JUMP;
    if (finGT(raw.TIMER_RANGE_US, 0)) out.TIMER_RANGE_US = raw.TIMER_RANGE_US;
    if (intIn(raw.MARKER_DELTA, 1, TIMER_WRAP - 1)) out.MARKER_DELTA = raw.MARKER_DELTA;
    if (intIn(raw.MARKER_ADD, 0, 9007199254740991)) out.MARKER_ADD = raw.MARKER_ADD;
    return out;
  } catch (e) {
    return d;
  }
}

export function createDecoder(config) {
  const cfg = readConfig(config);
  const halfRangeUs = cfg.TIMER_RANGE_US / 2;

  // Host clock (wall clock that may step backwards).
  let clockOffset = 0;
  let lastRaw = null;

  // Platter position.
  let ticks = 0;
  let haveCC = false;
  let prevCCValue = 0;
  let pendingCC = null; // { ticks, time } while a CC is held

  // Device clock.
  let timer = 0;
  let havePB = false;
  let prevPBValue = 0;
  let prevPBTime = 0;
  let ticksAtPrevPB = 0;
  let prevTimed = false;
  let prevTicksMoved = 0;
  let prevCountsPerTick = 0;

  // Taint from dropped pitch bends with untimed deltas.
  let tainted = false;
  let taintBad = false; // at least one tainting drop was untrusted or an unwrap error

  const st = {
    samples: 0, orphanPitchBends: 0, nullTimers: 0, markers: 0,
    timerErrors: 0, untrustedTimers: 0, malformed: 0, clockSteps: 0,
  };

  const isInt = (x) => typeof x === 'number' && Number.isInteger(x);
  const isFin = (x) => typeof x === 'number' && Number.isFinite(x);

  function stepClock(t) {
    if (lastRaw !== null && t < lastRaw) {
      clockOffset += lastRaw - t;
      st.clockSteps += 1;
    }
    lastRaw = t;
    return t + clockOffset;
  }

  function releasePendingNull() {
    const s = { ticks: pendingCC.ticks, timer: null, hostTimeUs: pendingCC.time };
    pendingCC = null;
    st.samples += 1;
    st.nullTimers += 1;
    return s;
  }

  function feedCC(value, time) {
    if (!haveCC) {
      haveCC = true;
      ticks = 0;
    } else {
      let d = (value - prevCCValue) & (CC_WRAP - 1);
      if (d > CC_WRAP / 2) d -= CC_WRAP; // signed unwrap; forward is up
      ticks += d;
    }
    prevCCValue = value;
    const out = pendingCC !== null ? releasePendingNull() : null;
    pendingCC = { ticks: ticks, time: time };
    return out;
  }

  function feedPB(value, time) {
    let kind = 'timed';
    let delta = 0;
    let ticksMoved = 0;
    let untrusted = false;
    const paired = pendingCC !== null && (time - pendingCC.time) <= cfg.PAIR_WINDOW_US;

    if (!havePB) {
      kind = 'first'; // reference pitch bend: no delta, timer reads 0
    } else {
      delta = (value - prevPBValue) & (TIMER_WRAP - 1);
      const gap = time - prevPBTime;
      ticksMoved = Math.abs(ticks - ticksAtPrevPB);
      if (delta === cfg.MARKER_DELTA) {
        kind = 'marker'; // device marker, whatever the host gap
        st.markers += 1;
        timer += cfg.MARKER_ADD;
      } else if (gap > cfg.TIMER_GAP_MAX_US) {
        kind = 'untrusted'; // trust gap
        st.untrustedTimers += 1;
        timer -= 1;
        untrusted = true;
      } else if (delta === 0) {
        kind = 'error'; // unwrap error
        st.timerErrors += 1;
        timer -= 1;
        untrusted = true;
      } else if (paired && tainted) {
        kind = 'taint';
        timer -= 1;
        untrusted = taintBad;
      } else if (
        ticksMoved >= 1 && prevTimed && prevTicksMoved >= 1 &&
        gap >= halfRangeUs &&
        (delta / ticksMoved) * cfg.WRAP_JUMP <= prevCountsPerTick
      ) {
        kind = 'untrusted'; // hidden wrap
        st.untrustedTimers += 1;
        timer -= 1;
        untrusted = true;
      } else {
        timer += delta; // timed delta
      }
    }

    if (paired) {
      tainted = false;
      taintBad = false;
    } else if (kind === 'marker') {
      tainted = true;
    } else if (kind === 'untrusted' || kind === 'error') {
      tainted = true;
      taintBad = true;
    }

    // Every pitch bend becomes the reference for the next delta.
    prevTimed = kind === 'timed';
    prevTicksMoved = ticksMoved;
    prevCountsPerTick = ticksMoved > 0 ? delta / ticksMoved : 0;
    prevPBValue = value;
    prevPBTime = time;
    ticksAtPrevPB = ticks;
    havePB = true;

    if (pendingCC === null) {
      st.orphanPitchBends += 1;
      return null;
    }
    if ((time - pendingCC.time) <= cfg.PAIR_WINDOW_US) {
      const s = { ticks: pendingCC.ticks, timer: timer, hostTimeUs: pendingCC.time };
      if (untrusted) s.untrusted = true;
      pendingCC = null;
      st.samples += 1;
      return s;
    }
    st.orphanPitchBends += 1; // too late to pair: dropped, pending CC released bare
    return releasePendingNull();
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      if (!isInt(status) || status < 0 || status > 255) { st.malformed += 1; return null; }
      if (!isInt(d1) || d1 < 0 || d1 > 127) { st.malformed += 1; return null; }
      if (!isInt(d2) || d2 < 0 || d2 > 127) { st.malformed += 1; return null; }
      if (!isFin(hostTimeUs)) { st.malformed += 1; return null; }
      if (status !== cfg.ccStatus && status !== cfg.pbStatus) { st.malformed += 1; return null; }
      if (status === cfg.ccStatus && d1 !== cfg.cc) { st.malformed += 1; return null; }
      const time = stepClock(hostTimeUs);
      if (status === cfg.ccStatus) return feedCC(d2, time);
      return feedPB(d1 + 128 * d2, time);
    },
    flush(hostTimeUs) {
      if (!isFin(hostTimeUs)) { st.malformed += 1; return null; }
      const time = stepClock(hostTimeUs);
      if (pendingCC !== null && (time - pendingCC.time) > cfg.PAIR_WINDOW_US) {
        return releasePendingNull();
      }
      return null;
    },
    pending() {
      return pendingCC !== null;
    },
    now(hostTimeUs) {
      if (!isFin(hostTimeUs)) return null;
      return stepClock(hostTimeUs);
    },
    stats() {
      return {
        samples: st.samples,
        orphanPitchBends: st.orphanPitchBends,
        nullTimers: st.nullTimers,
        markers: st.markers,
        timerErrors: st.timerErrors,
        untrustedTimers: st.untrustedTimers,
        malformed: st.malformed,
        clockSteps: st.clockSteps,
      };
    },
  };
}
