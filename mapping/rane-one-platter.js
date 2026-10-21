// Rane One (MK1) platter core (docs/spec.md §4, docs/plans/2026-10-19-M4-platter-core.md): decoding and wrap
// handling (M4-03) and the speed estimator (M4-05); the platter state machine and the hybrid switch-over decision
// follow in M4-06. Pure: it uses no Mixxx global and no loader syntax, so Node tests load this file as is
// (tests/helpers/load-platter.mjs) and tests/platter-pure.test.mjs keeps it that way.
//
// "Capture" below is captures/2026-10-19-quick/platter.jsonl (one deck, analysed in
// docs/research/2026-10-19-quick-capture-analysis.md, decision D19). Constants in RaneOnePlatter.DEFAULTS:
//   TICKS_PER_REV 3600          capture 20-36 s: 3598.2 ticks/rev if the motor ran at exactly 33 1/3. UNVERIFIED
//                               against 3584 until a mark-to-mark count (M5).
//   TIMER_HZ 2822400            capture 20-36 s: 2,822,469 timer counts per host second.
//   TICK_MOD 128                capture: CC 6 is a 7-bit running tick counter wrapping 127 -> 0 (D19).
//   TIMER_MOD 16384             capture: the pitch bend is a 14-bit timestamp, rising even when ticks fall (9-15 s).
//   RPM_33 100/3                capture 20-36 s fits 33 1/3 at 3600 ticks/rev; exactly 100/3 is UNVERIFIED.
//   RPM_45 45                   UNVERIFIED: no 45 rpm capture yet.
//   TIMER_MARKER_MIN 16382      capture: unsigned deltas 16383 (274x) and 16382 (7x) read as "5.8 ms or more", a
//                               saturating counter. UNVERIFIED (M5 check 2).
//   PAIR_WINDOW_US 2000         capture: every CC 6 is followed by its pitch bend within 1 ms (29,248 of 29,323 in
//                               the same host millisecond).
//   TIMER_GAP_MAX_US 20000      plan choice, UNVERIFIED: the capture's largest host gap before a real delta is 11 ms.
//   FILTER "one-euro"           D22: the plan's pick rule (smaller scratch lag) on tests/helpers/filter-bench.mjs.
//   EURO_MIN_CUTOFF_HZ 1, EURO_BETA 10, EURO_D_CUTOFF_HZ 20, and the alternative AB_ALPHA 0.5, AB_BETA 0.1:
//                               grid-searched on synthetic data (D22); on the capture's motor phase the 1-Euro
//                               reads 0.9964-1.0027. UNVERIFIED on other decks, speeds and torque settings.
// There is no speed limit for timing: a valid timer delta is timed however slow (D23), because below 0.086 of
// 33 1/3 every delta is a saturation marker anyway (capture, D20).
// The state-machine and estimator constants below are the plan's (M4-05/M4-06 use them); each is a plan choice or
// a plan one-liner over the capture, and all of them are UNVERIFIED tuning until M4-07 and M5.

var RaneOnePlatter = (function() {
    "use strict";

    const DEFAULTS = Object.freeze({
        TICKS_PER_REV: 3600,
        TIMER_HZ: 2822400,
        TICK_MOD: 128,
        TIMER_MOD: 16384,
        RPM_33: 100 / 3,
        RPM_45: 45,
        TIMER_MARKER_MIN: 16382,
        PAIR_WINDOW_US: 2000,
        TIMER_GAP_MAX_US: 20000,
        HOST_WINDOW_MS: 200,
        TAKEOVER_TOL: 0.03,
        HANDBACK_TOL: 0.01,
        TAKEOVER_MS: 10,
        SETTLE_MS: 150,
        SPINUP_MS: 1000,
        HELD_RATIO: 0.1,
        HELD_EXIT_RATIO: 0.2,
        BACKSPIN_RATIO: -0.5,
        BACKSPIN_EXIT_RATIO: -0.4,
        STALL_MS: 50,
        HELD_START_MS: 150,
        STOPPED_RATIO: 0.03,
        STOP_MS: 250,
        MOVE_RATIO: 0.05,
        RETARGET_MS: 0,
        FILTER: "one-euro",
        EURO_MIN_CUTOFF_HZ: 1,
        EURO_BETA: 10,
        EURO_D_CUTOFF_HZ: 20,
        AB_ALPHA: 0.5,
        AB_BETA: 0.1,
    });

    const isInt = function(x, min, max) {
        return typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
    };
    const isPositiveInt = function(x) {
        return isInt(x, 1, Number.MAX_SAFE_INTEGER);
    };
    const isPositive = function(x) {
        return typeof x === "number" && Number.isFinite(x) && x > 0;
    };
    const isNonNegative = function(x) {
        return typeof x === "number" && Number.isFinite(x) && x >= 0;
    };

    // config[key] if it passes `valid`, otherwise the fallback. A bad or missing config means all defaults.
    const option = function(config, key, valid, fallback) {
        try {
            if (config === null || typeof config !== "object" || Array.isArray(config)) {
                return fallback;
            }
            const value = config[key];
            return valid(value) ? value : fallback;
        } catch (ignored) {
            return fallback;
        }
    };

    // Decoder (plan: Decoder). feed() takes one message's bytes and the host time in µs and returns null or one
    // sample {ticks, timer, hostTimeUs}: ticks unwrapped from CC 6, timer the device clock unwrapped from the
    // pitch bend (null when the CC had none), hostTimeUs the CC's host time. A CC is held until its pitch bend
    // arrives within PAIR_WINDOW_US; the next CC, a late pitch bend or flush() releases it with timer null.
    const createDecoder = function(config) {
        const ccStatus = option(config, "ccStatus", function(x) { return isInt(x, 0x80, 0xff); }, 0xb0);
        const ccNumber = option(config, "cc", function(x) { return isInt(x, 0, 127); }, 6);
        const pbStatus = option(config, "pbStatus", function(x) { return isInt(x, 0x80, 0xff); }, 0xe0);
        const tickMod = option(config, "TICK_MOD", isPositiveInt, DEFAULTS.TICK_MOD);
        const timerMod = option(config, "TIMER_MOD", isPositiveInt, DEFAULTS.TIMER_MOD);
        const markerMin = option(config, "TIMER_MARKER_MIN", isPositiveInt, DEFAULTS.TIMER_MARKER_MIN);
        const pairWindowUs = option(config, "PAIR_WINDOW_US", isNonNegative, DEFAULTS.PAIR_WINDOW_US);
        const gapMaxUs = option(config, "TIMER_GAP_MAX_US", isNonNegative, DEFAULTS.TIMER_GAP_MAX_US);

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
        let lastHostUs = -Infinity;
        let hostOffsetUs = 0; // absorbs host clocks stepping backwards (D21)
        let lastCc = null;
        let ticks = 0;
        let lastPb = null;
        let lastPbHostUs = 0;
        let timer = 0;
        // A dropped pitch bend's delta was untimed, so the next sample must be too: null, "marker" or "untrusted".
        let tainted = null;
        let untrusted = false; // the last pitch bend's timer has no device time behind it (not a marker)
        let pendingCc = null; // {ticks, hostTimeUs} of a CC waiting for its pitch bend

        const malformed = function() {
            stats.malformed++;
            return null;
        };

        // `untrusted: true` marks a sample whose timer is -1 for want of device time (a host gap or an unwrap
        // error), so the estimator can tell it from a saturation marker, which does say something (D23).
        const emit = function(cc, sampleTimer) {
            pendingCc = null;
            stats.samples++;
            if (sampleTimer === null) {
                stats.nullTimers++;
                return {ticks: cc.ticks, timer: null, hostTimeUs: cc.hostTimeUs};
            }
            if (untrusted) {
                return {ticks: cc.ticks, timer: sampleTimer, hostTimeUs: cc.hostTimeUs, untrusted: true};
            }
            return {ticks: cc.ticks, timer: sampleTimer, hostTimeUs: cc.hostTimeUs};
        };

        // Every pitch bend, paired or not, moves the device clock on, so the cumulative timer is never re-based
        // and the next delta is always taken from the last pitch bend seen. A delta that can't be trusted for
        // timing adds -1, the same as a saturation marker. When that happens on a dropped pitch bend, the next
        // paired one adds -1 too: otherwise the sample after it would look cleanly timed over an untimed span.
        const advanceTimer = function(value, hostTimeUs, paired) {
            let status = null; // null (the first pitch bend), "timed", "marker" or "untrusted"
            if (lastPb !== null) {
                const u = ((value - lastPb) % timerMod + timerMod) % timerMod;
                if (u >= markerMin) {
                    stats.markers++;
                    timer += u - timerMod;
                    status = "marker";
                } else if (hostTimeUs - lastPbHostUs > gapMaxUs) {
                    stats.untrustedTimers++;
                    timer -= 1;
                    status = "untrusted";
                } else if (u === 0) {
                    stats.timerErrors++;
                    timer -= 1;
                    status = "untrusted";
                } else if (paired && tainted !== null) {
                    timer -= 1;
                    status = tainted;
                } else {
                    timer += u;
                    status = "timed";
                }
            }
            untrusted = status === "untrusted";
            if (paired) {
                tainted = null;
            } else if (status === "marker" || status === "untrusted") {
                tainted = tainted === "untrusted" ? tainted : status;
            }
            lastPb = value;
            lastPbHostUs = hostTimeUs;
        };

        // The host time in µs on a clock that never runs backwards, or null if it isn't a finite number. A
        // backward step (Date.now() is a wall clock) is absorbed into an offset, so time carries on from the
        // last value instead of every later message being rejected (D21).
        const hostTime = function(hostTimeUs) {
            if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
                return null;
            }
            let t = hostTimeUs + hostOffsetUs;
            if (t < lastHostUs) {
                stats.clockSteps++;
                hostOffsetUs += lastHostUs - t;
                t = lastHostUs;
            }
            lastHostUs = t;
            return t;
        };

        const feedUnguarded = function(status, d1, d2, rawHostTimeUs) {
            if (!isInt(status, 0, 0xff) || !isInt(d1, 0, 127) || !isInt(d2, 0, 127)) {
                return malformed();
            }
            const isCc = status === ccStatus && d1 === ccNumber;
            if (!isCc && status !== pbStatus) {
                return malformed();
            }
            const hostTimeUs = hostTime(rawHostTimeUs);
            if (hostTimeUs === null) {
                return malformed();
            }
            if (isCc) {
                const released = pendingCc === null ? null : emit(pendingCc, null);
                if (lastCc !== null) {
                    let delta = ((d2 - lastCc) % tickMod + tickMod) % tickMod;
                    if (delta >= tickMod / 2) {
                        delta -= tickMod;
                    }
                    ticks += delta;
                }
                lastCc = d2;
                pendingCc = {ticks: ticks, hostTimeUs: hostTimeUs};
                return released;
            }
            const paired = pendingCc !== null && hostTimeUs - pendingCc.hostTimeUs <= pairWindowUs;
            advanceTimer(d1 | (d2 << 7), hostTimeUs, paired);
            if (paired) {
                return emit(pendingCc, timer);
            }
            stats.orphanPitchBends++;
            return pendingCc === null ? null : emit(pendingCc, null);
        };

        const flushUnguarded = function(rawHostTimeUs) {
            const hostTimeUs = hostTime(rawHostTimeUs);
            if (hostTimeUs === null) {
                return malformed();
            }
            if (pendingCc !== null && hostTimeUs - pendingCc.hostTimeUs > pairWindowUs) {
                return emit(pendingCc, null);
            }
            return null;
        };

        return {
            feed: function(status, d1, d2, hostTimeUs) {
                try {
                    return feedUnguarded(status, d1, d2, hostTimeUs);
                } catch (ignored) {
                    return malformed();
                }
            },
            // Releases a CC held longer than PAIR_WINDOW_US (timer null); otherwise null.
            flush: function(hostTimeUs) {
                try {
                    return flushUnguarded(hostTimeUs);
                } catch (ignored) {
                    return malformed();
                }
            },
            // True while a CC waits for its pitch bend; callers skip a heartbeat then (plan: Decoder, Pairing).
            pending: function() {
                return pendingCc !== null;
            },
            stats: function() {
                return Object.assign({}, stats);
            },
        };
    };

    // α-β filter on position against device time (plan: Speed estimator, Candidate filters). x and v are the
    // platter's position in ticks and its speed in ticks/s; update() takes the new ticks and the device seconds
    // since the last update and returns v.
    const createAlphaBeta = function(alpha, beta) {
        let x = 0;
        let v = 0;
        return {
            seed: function(ticks, ticksPerS) {
                x = ticks;
                v = ticksPerS;
            },
            rebase: function(ticks) {
                x = ticks;
            },
            update: function(ticks, dt) {
                x += v * dt;
                const residual = ticks - x;
                x += alpha * residual;
                v += beta * residual / dt;
                return v;
            },
        };
    };

    // 1-Euro filter (Casiez et al. 2012) on the instantaneous speed: a low-pass whose cutoff rises with the
    // filtered rate of change. Speeds are in ratio units here so the cutoffs don't depend on rpm.
    const createOneEuro = function(minCutoffHz, beta, dCutoffHz, nominal) {
        const smoothing = function(cutoffHz, dt) {
            return 1 / (1 + 1 / (2 * Math.PI * cutoffHz * dt));
        };
        let x = 0;
        let dx = 0;
        return {
            seed: function(ticks, ticksPerS) {
                x = ticksPerS / nominal;
                dx = 0;
            },
            rebase: function() {},
            update: function(ticks, dt, ticksPerS) {
                const raw = ticksPerS / nominal;
                dx += smoothing(dCutoffHz, dt) * ((raw - x) / dt - dx);
                x += smoothing(minCutoffHz + beta * Math.abs(dx), dt) * (raw - x);
                return x * nominal;
            },
        };
    };

    // Speed estimator (plan: Speed estimator; the filter is D22). push() takes a decoder sample or a heartbeat
    // ({ticks: the last ticks, timer: null, hostTimeUs: now}) and returns {ratio, timed}: the platter's signed
    // speed relative to NOMINAL_TICKS_PER_S at config.rpm, and whether it comes from the device timestamps
    // (true) or from host time over HOST_WINDOW_MS (false).
    const createSpeedEstimator = function(config) {
        const ticksPerRev = option(config, "TICKS_PER_REV", isPositive, DEFAULTS.TICKS_PER_REV);
        const timerHz = option(config, "TIMER_HZ", isPositive, DEFAULTS.TIMER_HZ);
        const rpm = option(config, "rpm", isPositive, DEFAULTS.RPM_33);
        const markerMin = option(config, "TIMER_MARKER_MIN", isPositive, DEFAULTS.TIMER_MARKER_MIN);
        const windowUs = 1000 * option(config, "HOST_WINDOW_MS", isPositive, DEFAULTS.HOST_WINDOW_MS);
        const stallUs = 1000 * option(config, "STALL_MS", isNonNegative, DEFAULTS.STALL_MS);
        const gapMaxUs = option(config, "TIMER_GAP_MAX_US", isNonNegative, DEFAULTS.TIMER_GAP_MAX_US);
        const filterName = option(config, "FILTER", function(x) {
            return x === "alpha-beta" || x === "one-euro";
        }, DEFAULTS.FILTER);
        const nominal = ticksPerRev * rpm / 60; // NOMINAL_TICKS_PER_S
        const timerPerTick = timerHz / nominal;
        const filter = filterName === "one-euro"
            ? createOneEuro(
                option(config, "EURO_MIN_CUTOFF_HZ", isPositive, DEFAULTS.EURO_MIN_CUTOFF_HZ),
                option(config, "EURO_BETA", isNonNegative, DEFAULTS.EURO_BETA),
                option(config, "EURO_D_CUTOFF_HZ", isPositive, DEFAULTS.EURO_D_CUTOFF_HZ),
                nominal)
            : createAlphaBeta(
                option(config, "AB_ALPHA", isPositive, DEFAULTS.AB_ALPHA),
                option(config, "AB_BETA", isPositive, DEFAULTS.AB_BETA));

        const stats = {
            pushed: 0,
            timed: 0,
            untimed: 0,
            reseeds: 0,
            repeats: 0,
            clampedTimes: 0,
            heldOverStall: 0,
            malformed: 0,
        };
        let result = {ratio: 0, timed: false};
        let previous = null; // the last well-formed sample as pushed, for repeats
        let lastHostUs = -Infinity;
        let lastRealUs = -Infinity; // host time of the last sample that wasn't a heartbeat
        let lastTimedUs = -Infinity; // host time of the last sample with a valid timer delta
        let lastTicks = null;
        let ref = null; // {ticks, timer, hostUs} of the last sample with a timer: timed deltas start there
        let timedMode = false; // the filter is seeded and has followed every sample since
        // (host time, ticks) of recent pushes, oldest first from ringHead, for the host-time path.
        const ringUs = [];
        const ringTicks = [];
        let ringHead = 0;

        const answer = function(ratio, timed) {
            result = {ratio: ratio, timed: timed};
            if (timed) {
                stats.timed++;
            } else {
                stats.untimed++;
            }
            return {ratio: ratio, timed: timed};
        };

        // Ticks moved over the last HOST_WINDOW_MS of host time (fewer while the ring holds less), as a ratio.
        // The position at the window's start is interpolated between the two pushes around it.
        // Adds a push to the ring and drops what the window no longer needs, on every push, so a long timed run
        // can't grow it.
        const record = function(t, ticks) {
            ringUs.push(t);
            ringTicks.push(ticks);
            const from = t - windowUs;
            while (ringHead + 1 < ringUs.length && ringUs[ringHead + 1] <= from) {
                ringHead++;
            }
            if (ringHead > 512) {
                ringUs.splice(0, ringHead);
                ringTicks.splice(0, ringHead);
                ringHead = 0;
            }
        };
        const hostRatio = function(t) {
            const from = t - windowUs;
            let baseTicks = ringTicks[ringHead];
            let window = t - ringUs[ringHead];
            if (ringUs[ringHead] <= from && ringHead + 1 < ringUs.length) {
                const t0 = ringUs[ringHead];
                const t1 = ringUs[ringHead + 1];
                baseTicks += (ringTicks[ringHead + 1] - baseTicks) * (from - t0) / (t1 - t0);
                window = windowUs;
            }
            if (!(window > 0)) {
                return 0;
            }
            return (ringTicks[ringTicks.length - 1] - baseTicks) / (window / 1e6) / nominal;
        };

        // The host-time path, for samples the device didn't time. Its window is 200 ms, so after fast motion it
        // lags; a saturation marker narrows it to [lo, hi], what the device's own clock allows.
        const untimed = function(t, lo, hi) {
            timedMode = false;
            return answer(Math.min(Math.max(hostRatio(t), lo), hi), false);
        };
        const hold = function() {
            stats.heldOverStall++;
            return Object.assign({}, result);
        };

        const pushUnguarded = function(sample) {
            const ticks = sample.ticks;
            const timer = sample.timer;
            const hostTimeUs = sample.hostTimeUs;
            const timerOk = timer === null || (typeof timer === "number" && Number.isFinite(timer));
            if (!Number.isSafeInteger(ticks) || !timerOk || typeof hostTimeUs !== "number" ||
                !Number.isFinite(hostTimeUs)) {
                stats.malformed++;
                return Object.assign({}, result);
            }
            if (previous !== null && previous.ticks === ticks && previous.timer === timer &&
                previous.hostTimeUs === hostTimeUs) {
                stats.repeats++;
                return Object.assign({}, result);
            }
            previous = {ticks: ticks, timer: timer, hostTimeUs: hostTimeUs};
            let t = hostTimeUs;
            if (t < lastHostUs) {
                stats.clampedTimes++;
                t = lastHostUs;
            }
            lastHostUs = t;
            record(t, ticks);

            if (timer === null && ticks === lastTicks) {
                // A heartbeat. Within STALL_MS of the last real sample it may be a host-side MIDI stall, not a
                // still platter (a held record keeps sending), so it changes nothing yet. After that, no tick in
                // the silence caps the speed at one tick in it, whatever the 200 ms window still holds.
                if (t - lastRealUs < stallUs) {
                    return hold();
                }
                const cap = 1e6 / (t - lastRealUs) / nominal;
                return untimed(t, -cap, cap);
            }
            lastRealUs = t;
            lastTicks = ticks;
            if (timer === null) {
                // A lost pitch bend. The next timed delta starts at ref and covers this sample's ticks too, so
                // shortly after a timed sample the filter's ratio stands.
                return timedMode && t - lastTimedUs <= gapMaxUs ? hold() : untimed(t, -Infinity, Infinity);
            }
            if (ref === null) {
                ref = {ticks: ticks, timer: timer, hostUs: t};
                return untimed(t, -Infinity, Infinity);
            }
            const dTicks = ticks - ref.ticks;
            const dTimer = timer - ref.timer;
            const refHostUs = ref.hostUs;
            ref = {ticks: ticks, timer: timer, hostUs: t};
            if (!(dTimer > 0)) {
                filter.rebase(ticks);
                if (sample.untrusted === true) {
                    // No device time (the decoder saw a host gap over TIMER_GAP_MAX_US or an unwrap error). Soon
                    // after a timed sample it is most likely the first of a host-side burst, whose ticks are
                    // older than its host time, so the ratio stands, as it does for heartbeats.
                    return timedMode && t - lastTimedUs < stallUs ? hold() : untimed(t, -Infinity, Infinity);
                }
                // A saturation marker: the device saw at least TIMER_MARKER_MIN counts since its last tick
                // (UNVERIFIED reading of the capture's 16382/16383, M5 check 2), so the speed over the span lies
                // between 0 and dTicks ticks in that time, and in no more than the host time since `ref`. Without
                // the cap a scratch reversal or a creep after fast motion would read the 200 ms window (D23).
                const spanUs = t - refHostUs;
                let bound = dTicks * timerPerTick / markerMin;
                if (spanUs > 0) {
                    bound = dTicks < 0 ? Math.max(bound, dTicks * 1e6 / spanUs / nominal)
                        : Math.min(bound, dTicks * 1e6 / spanUs / nominal);
                }
                return untimed(t, Math.min(0, bound), Math.max(0, bound));
            }
            // A valid delta is timed at any speed (D23): the device only sends one below 5.8 ms per tick.
            const dt = dTimer / timerHz;
            const instant = dTicks / dt;
            lastTimedUs = t;
            if (!timedMode) {
                filter.seed(ticks, instant);
                timedMode = true;
                stats.reseeds++;
                return answer(instant / nominal, true);
            }
            const ratio = filter.update(ticks, dt, instant) / nominal;
            if (!Number.isFinite(ratio)) {
                return untimed(t, -Infinity, Infinity);
            }
            return answer(ratio, true);
        };

        return {
            push: function(sample) {
                stats.pushed++;
                try {
                    return pushUnguarded(sample);
                } catch (ignored) {
                    stats.malformed++;
                    return Object.assign({}, result);
                }
            },
            // ringSize: the pushes the host-time window holds now.
            stats: function() {
                return Object.assign({ringSize: ringUs.length - ringHead}, stats);
            },
        };
    };

    return Object.freeze({
        DEFAULTS: DEFAULTS,
        createDecoder: createDecoder,
        createSpeedEstimator: createSpeedEstimator,
    });
})();
