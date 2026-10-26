# Rane One (MK1) mapping for Mixxx: spec

- **Owner:** Michael · **Last updated:** 2026-10-26 · **Status:** M1–M6 done; run `rane-one-mixxx-2026-10-24`
  (M5 Truth, then M6 Non-platter mapping; plans `docs/plans/2026-10-24-M5-truth.md`, `docs/plans/2026-10-24-M6-mapping.md`)
  on the 2026-10-23 census
- Rules for every session: `CLAUDE.md`. Decisions: `docs/decisions.md`. Research: `docs/research/`.

## 1. Goal

Michael plays live events on Mixxx with his Rane One. Every control works, and the motorized platters feel like
Serato: the record turns with the track, a hand on the platter scratches, and letting go hands control back
cleanly. Pitch stays clean while the platter just spins. **Accuracy over features:** a missing feature is fine, a
wobble or a jump in front of a crowd is not.

Nobody has done this before: Mixxx ships no Rane One mapping, and no motorized controller fully works in Mixxx
(see `docs/research/2026-10-19-prior-art.md`).

## 2. How the platters will work (D1: hybrid, settled by Michael 2026-10-24)

- **Mixxx is the clock while the platter is "just spinning".** The track plays at the pitch fader's rate.
- The mapping continuously compares the platter's measured speed with the expected speed. When it deviates
  beyond a tolerance (a hand, a nudge, a backspin, the platter stopped), control goes to the platter through
  **absolute position** (`scratch_position`, which did not drift in ronso's comparison in mixxxdj/mixxx#14004;
  check that 2.5.6 has it, otherwise choose the best available control and record why).
- When the platter settles back to the expected speed, control returns to Mixxx's clock without a jump.
- Speed comes from the **controller's own timestamps** (Mixxx gives scripts no host timestamps and polls MIDI
  every 5 ms on Linux). The quick capture shows the One sends them (D19, the decision M4-01 called D12;
  `docs/research/2026-10-19-quick-capture-analysis.md`, from `captures/2026-10-19-quick/platter.jsonl`): CC 6 is
  a 7-bit running tick counter (about 3600 ticks/rev), and the pitch bend paired with it is a 14-bit timestamp at
  about 2,822,400 Hz. The timestamp covers only 5.8 ms, so below 0.086× of 33⅓ the speed is bounded rather than
  timed (D20, D23). The filter is the 1-Euro (D22, the decision M4-05 called D13). VERIFIED on the second deck (same
  format on channel 2, M5-04) and at torque LOW; 45 rpm is not data (the MK1 has no hardware switch, D26) and torque
  HIGH is UNVERIFIED (round 2). Motor at pitch centre: 33.31–33.32 rpm (deck 1), 33.24–33.28 (deck 2); the pitch fader
  is ±50 % on both decks (D27).
- The One sends **no touch message**, so a hand on the record is inferred from speed (the M4 state machine).
  VERIFIED for taps on the vinyl top with the motor off (census takes 10 and 14: only CC 6 + pitch bend, 6 and 3
  one-tick moves over five taps each; `docs/research/2026-10-24-census-analysis.md` § Platter format). Motor on and the
  platter edge: UNVERIFIED (round 2).
- The switch-over is where it can go wrong, so it gets the most tests.

## 3. Acceptance numbers (for the platter milestones; tune them once measured)

| What | How it's measured | Target |
|---|---|---|
| Pitch stability, motor on, hands off | 1 kHz test tone through Mixxx (`tools/make-test-audio tone`), recorded (`tools/record-output`), analyzed (`tools/wow-flutter`, D12) | wow & flutter ≤ 0.1 % peak, `dropouts 0` |
| Drift, motor on | 5 min: integrated platter position vs Mixxx `playposition` (`tools/drift` on the D11 telemetry log, M7) | max \|drift\| < 10 ms |
| Return to mark | cue, scratch routine, platter back to a tape mark | ≤ 1/50 revolution (no M3 tool: by eye, M8) |
| Switch-over | 20 touch/release cycles, recorded (`tools/record-output`) | no audible discontinuity; no sample jump > 1 ms (no M3 tool yet; `tools/make-test-audio clicks` is for M7/M8) |
| Failure | unplug USB, garbage MIDI, a script exception | the music keeps playing at the fader rate |

## 4. Architecture

- `mapping/Rane-One.midi.xml`: the controller definition; script files listed in order.
- `mapping/rane-one-platter.js`: **pure** platter core (decode messages → position/speed; the counter and
  timestamp wrap; the platter state machine; the hybrid switch-over decision). Loaded by Mixxx and by Node tests.
- `mapping/Rane-One-scripts.js`: Mixxx glue, Components JS, everything that touches `engine`/`midi`.
- `tools/`: capture, replay, analysis, the Mixxx dev launcher and `midi-send` (the hardware safety gate).
- `captures/<YYYY-MM-DD>-<label>/`: recorded MIDI (committed; small), each with a `README.md` saying what was done.
- Replays go into Mixxx through `Midi Through` (ALSA seq client 14), with the mapping bound to that port.

## 5. Milestones

### Night 1 (queued 2026-10-19): M1–M4. No hardware output; Michael is asleep.

**M1 · Dev loop.** **Done 2026-10-19** (plan and evidence: `docs/plans/2026-10-19-M1-dev-loop.md`). A session can
launch Mixxx safely, load the mapping, feed it MIDI and read the result.
- `tools/mixxx-dev`: start/stop Flatpak Mixxx with the dev profile (`--settings-path
  ~/.var/app/org.mixxx.Mixxx/dev-profile/ --controller-debug --controller-abort-on-warning --developer`),
  tracking its pid; the dev profile's sound config is 48 kHz and outputs to a PipeWire null sink (a tool creates
  and removes the sink; never the default sink). Prove the Flatpak can read and write the dev profile path.
- `tools/install-mapping`: copy `mapping/` into the dev profile's `controllers/`.
- A minimal `mapping/Rane-One.midi.xml` plus scripts (init/shutdown that log one line each) that Mixxx loads with
  **no warnings** under `--controller-abort-on-warning`, bound to `Midi Through` for replay tests (and to the
  real "Rane ONE" port when present). Evidence: the log lines.
- A MIDI byte-stream parser (running status, SysEx, real-time bytes) with unit tests; it's the base for capture
  and replay.

**M2 · Capture and replay.** **Done 2026-10-21** (plan: `docs/plans/2026-10-19-M2-capture-replay.md`; review:
`.harness/runs/rane-one-mixxx-2026-10-19/reviews/M2-findings.md`). Recording the controller is cheap, labelled
and repeatable.
- `tools/capture`: record from a port **by name** into `captures/<session>/<step>.jsonl` (one message per line:
  host time in µs, raw bytes, parsed form). Zero-dependency options to weigh: reading the rawmidi device
  (`/dev/snd/midiC<card>D0`) from Node with `process.hrtime`, or `arecordmidi`. It is read-only.
- `tools/capture-session`: an **interactive guided protocol** Michael runs at the controller. It prompts each step,
  records it to its own file, and lets him redo a step. Steps are in §6.
- `tools/replay`: JSONL → a timed stream into `Midi Through` via `tools/midi-send play` (or an equivalent that also
  goes through the gate), preserving the timing.
- `tools/census`: from a census capture, write `reference/rane-one-mk1-midi-map.csv` (control → status, channel,
  number, value range, which ones send on release, which ones send 14-bit pairs) and a diff against the MK2 djay
  CSV.
- Tests with fixture captures (hand-made in the expected format; no hardware).
- **Write `HARDWARE-TESTS.md`**: what Michael runs in the morning (`tools/capture-session`), how long it takes,
  what to have ready (tape mark on each platter), and how to commit the result. This is the night's handoff;
  give it `after` only on the capture-session feature so nothing else can block it.

**M3 · Measurement tools.** **Done 2026-10-21** (plan: `docs/plans/2026-10-19-M3-measurement.md`; review:
`.harness/runs/rane-one-mixxx-2026-10-19/reviews/M3-findings.md`). Objective numbers for later milestones, all
testable without hardware.
- `tools/make-test-audio`: a 1 kHz sine and a click track (48 kHz WAV, written by Node).
- `tools/wow-flutter`: WAV in → frequency-deviation stats (peak, RMS, weighted if feasible). Tests: synthetic
  tones with a known FM depth come back within tolerance.
- `tools/drift`: a telemetry log (platter ticks + timestamps + `playposition`, written by a debug setting in the
  mapping later) → drift over time. Tests on synthetic logs.
- Recording Mixxx's output: `pw-record` from the null sink's monitor; ffmpeg is available for conversion.

**M4 · Platter core, hypothesis edition.** **Done 2026-10-21** (plan: `docs/plans/2026-10-19-M4-platter-core.md`;
analysis: `docs/research/2026-10-19-quick-capture-analysis.md`; review:
`.harness/runs/rane-one-mixxx-2026-10-19/reviews/M4-findings.md`). `captures/` did hold real platter data
(`captures/2026-10-19-quick/platter.jsonl`, deck 1, 33⅓), so the core follows it, not the hypothesis below: D19
(capture wins, the feature list's "D12") replaces the 28 sectors with a 7-bit running counter and reads the
timestamp's −1 as saturation, D20/D23 set how slow motion is timed, D22 (the feature list's "D13") picks the 1-Euro
filter, D21 absorbs a host clock stepping back, and D24 *default* keeps a host stall's burst from moving the track
twice. `tools/platter-run` gives the timeline Michael played on that capture with 0 control flips under 20 ms.
Every constant past that one capture is **UNVERIFIED** (header of `mapping/rane-one-platter.js`) until M5.
As queued: built against the Twelve/V7-family format, **marked UNVERIFIED** until M5 confirms it against real
captures (if `captures/` already holds real platter data, use it and say so).
- Hypothesis (from `docs/research/2026-10-19-prior-art.md` §2): position on a CC as 0–127 within each of 28 sectors
  (3600 ticks/rev), plus a 14-bit timestamp counter on pitch-bend at 2,822,400 Hz; expected timer ticks per
  encoder tick = 2822400·60 / (3600·RPM). Every constant is a named, configurable value.
- Decoder, the counter and timestamp wrap, speed estimation (choose and justify the filter on synthetic data; the
  1-Euro filter and α-β are both candidates), the state machine (stopped · motor at speed · touched/held ·
  scratching · backspin · settling), and the hybrid switch-over decision as a pure function.
- `tools/synth-platter`: generates captures in the M2 format from a motion script (constant 33⅓ with jitter,
  scratch patterns, a backspin, very slow motion below 0.05×, dropped messages, a burst after a stall).
- Tests cover every wrap, every state transition and the slow-motion limit.

### After Michael's capture session (night 2 onward; not queued yet)

- **M5 · Truth.** **Done 2026-10-24** (plan `docs/plans/2026-10-24-M5-truth.md`, analysis
  `docs/research/2026-10-24-census-analysis.md`, review `.harness/runs/rane-one-mixxx-2026-10-24/reviews/M5-findings.md`).
  Check the M4 core against the captures; correct the decoder; record every surprise.
  Answers: the platter message format and resolution, whether the host can command the motor at all, what Shift+
  Slip, the Stop Time knob and the 33/45 switch send, and the state dump at power-on. Open questions from the quick
  capture (`docs/research/2026-10-19-quick-capture-analysis.md`, "What M5 must check" and "What the core sees"):
  1. Does the hold pattern (≈ 16 messages/s, CC 6 ±1, timestamp −1) repeat on both decks, at 33 and 45, at torque
     LOW and HIGH, with a hand on the record and on the platter edge?
  2. Do −1/−2 (16383/16382 unsigned) really mean "5.8 ms or more" (saturation)? Look for a −1 whose neighbours put
     it under 5.8 ms, or any unsigned delta from 16,304 to 16,382, in slow steady hand turns. D20, D23 and D24
     depend on it.
  3. Is the motor-off ±1 dither (≤ 0.018× over 200 ms) real motion or encoder noise? It sets `STOPPED_RATIO`.
  4. Ticks per revolution: ten turns counted mark to mark, to tell 3600 from 3598 (or 3584 with a fast motor).
  5. Which button note 0 ch 1 is (Play is the guess), and does any touch message exist?
  6. Re-run `tools/platter-run` on every session capture: backspin (T1–T3), a record held through Play (T5a, T6)
     and a decoder-`untrusted` sample (D24) never occur in the quick capture, and the glitch count (control flips
     under 20 ms) must stay 0 on deck 2, at 45 rpm and at torque LOW.
  7. The state-machine tuning (`TAKEOVER_MS`, `SETTLE_MS`, `SPINUP_MS`, `HELD_START_MS`, `STALL_MS`, …) and the
     review's `WRAP_JUMP` are plan choices to check against the session captures. Whether the spin-down should run
     under platter control (T8), and how Mixxx delivers a stalled backlog (`BURST_MS`, D24), are M7's.
  **Answers** (M5-09; `captures/2026-10-23-census/` takes, details in `docs/research/2026-10-24-census-analysis.md`
  by section; "round 2 N" is step N of `HARDWARE-TESTS.md` `## Round 2`):
  - **A1 Platter format and resolution.** Both decks send CC 6 (7-bit running tick counter, wraps 127 ↔ 0) followed by
    a pitch bend (14-bit timestamp, about 2,822,400 counts/s) on the deck's own channel: ch 1 deck 1, ch 2 deck 2.
    **3600 ticks per revolution**: takes 09 (deck 1, net +36,008, +35,994 after the start backlog) and 13 (deck 2,
    net +35,987); the period, without the mark, is 3599.8–3600.0 on deck 1 and 3598.6–3600.1 on deck 2 (§ Platter
    format). Timer rate: deck 1 2,822,403 (take 15), deck 2 2,822,501 (take 21, § Motor).
  - **A2 Can the host command the motor?** UNVERIFIED. No take can show it: the One runs its own motor, the host
    sent nothing in any take. Nothing is sent to find out (D13 rules, no SysEx); **D26 *default***: 33⅓ only.
    Needs Serato's traffic (D8). Not a round 2 step.
  - **A3 Shift+Slip.** Note 10 on ch 5 (deck 1) / ch 6 (deck 2), on and off, sent with Shift (note 50 ch 16); per
    Michael it toggles motor-off mode (Play no longer spins the platter; again turns it back), UNVERIFIED by capture:
    take 25 toggled it with both motors stopped and never pressed Play in the mode. Whether the
    One sends Play in that mode: round 2 optional 11.
  - **A4 Stop Time knob.** CC 72 on the deck's channel, 0 / 60 / 127 at min / 12 o'clock / max; spin-down to 0.1:
    0.2–0.4 s at min, 2.7 s at 12 o'clock, 6.2–6.3 s at max (takes 19, 20, 33, 34, § Shift+Slip and Stop Time).
  - **A5 33/45.** The MK1 has no hardware switch; 45 rpm is set in Serato (Michael's notes on takes 16 and 22,
    which are not data). `RPM_45` stays UNVERIFIED and unused (**D26**). No round 2 step.
  - **A6 Power-on dump.** Take 01: 193 messages in two bursts (133 at 1.993 s, 60 at 3.003 s): every button released
    and every knob, fader and the torque switch at its position. A state dump, not stray note-offs. Whether it
    comes on every port open: UNVERIFIED (CLAUDE.md saw nothing on a second listen); round 2 optional 10 (replug).
  - **Torque.** Switch = CC 96 on ch 15 (0 LOW, 127 HIGH; take 25 at 34.571 s and 37.606 s). Every motor take is at
    LOW; HIGH: UNVERIFIED, **round 2 steps 6 and 7**.
  - **1 Hold pattern.** Repeats on both decks at 33 and torque LOW: ±1 tick, all markers, 16.4 messages/s (deck 1,
    take 17) and 10.2/s (deck 2, take 31). 45 rpm: not data (D26). Torque HIGH and the hand on the platter edge:
    UNVERIFIED, **round 2 steps 6 and 7**.
  - **2 Saturation.** Confirmed with one exception: −1/−2 mean "5.8 ms or more"; three −1s in 08 and 15 that follow a
    fast timed delta are mis-timed messages (**D28 *default***). Takes 07, 08, 12, 15, 29.
  - **3 Motor-off ±1 dither.** Real motion, not encoder noise: a 0–13 tick roll-back after each stop (≤ 0.015×), then
    silence. `STOPPED_RATIO` 0.03 stays. Takes 19, 20, 33, 34.
  - **4 Ticks per revolution.** 3600 (A1). Takes 09, 13.
  - **5 Note 0, and touch.** Note 0 on ch 1/2 is **Play/Stop** (every motor start and stop in 15, 19, 20, 23, 25 and 21,
    24, 33, 34 follows it). **No touch message**: five taps on the vinyl top with the motor off
    gave only CC 6 + pitch bend, 12 messages in 10 and 6 in 14. With the motor on and on the platter edge:
    UNVERIFIED, **round 2 steps 5 and 7**.
  - **6 Glitches.** `tools/platter-run-all` over 24 platter takes on both decks: 0 control flips under 20 ms on every
    take (§ Platter runs). Backspin (18, 32) and a record held at speed (17, 31: T7 then T10) occur. A record held through a Play press (T5a,
    T6's timeout) is in no take: UNVERIFIED, **round 2 step 2**. The only `untrusted` samples (15, 21) follow the start
    backlog while the deck is stopped, so D24 is never armed: UNVERIFIED (M7, not a round 2 item).
  - **7 Constants.** Every `RaneOnePlatter.DEFAULTS` key checked; one new, `MARKER_GLITCH_FRACTION` 0.25 (**D28**);
    `WRAP_JUMP` 1.8 stands (max shrink 1.48× after a ≥ 2.9 ms gap); torque HIGH values UNVERIFIED (**round 2 steps 6,
    7**); `RPM_45` and `BURST_MS` need no hardware round (D26, M7). Also settled: the pitch fader is ±50 % on both
    decks, Range sends only note 43 and changes nothing on the motor (**D27 *default***, takes 23, 24; which physical
    end is fast: **round 2 step 8**); deck 1's reverse pad runs the motor backward (take 15, **D29 *default***); the
    strip sends CC 43 + CC 75 as 14 bits (take 26; release UNVERIFIED).
  - **Still open, all in round 2:** FX with Shift (1), Play per deck in a census take (2), the deck contour section (3),
    the reverse pad's own message (4), deck/layer buttons (photos), and the `unknown`/`mk2` rows of
    `reference/rane-one-mk1-controls.csv` (9).
- **M6 · Non-platter mapping.** **Done 2026-10-26** (plan `docs/plans/2026-10-24-M6-mapping.md`, reference
  `docs/mapping-reference.md`, replay check `.harness/runs/rane-one-mixxx-2026-10-24/checks/M6-replay.md`, review
  `.harness/runs/rane-one-mixxx-2026-10-24/reviews/M6-findings.md`; decisions D30–D35).
  Every control from the MK1 census: transport, mixer, EQ/filter, pads and their
  modes, loops, FX, shift layers, soft takeover for faders/knobs. A replayed census drives the right Mixxx
  controls (checked in the log).
- **M7 · Platters in Mixxx.** The core wired in: hybrid playback, telemetry behind a debug setting, failure
  fallback. Replays of real captures through Mixxx meet §3 where measurable without hands.
  - Expose the switch-over tolerances and timers (D25: at least `TAKEOVER_TOL`, `HANDBACK_TOL`, `TAKEOVER_MS`,
    `SETTLE_MS`, `HELD_RATIO`, `HELD_EXIT_RATIO`, `STALL_MS`, `STOP_MS`, `SPINUP_MS`, `HELD_START_MS`,
    `BACKSPIN_RATIO`) as user settings in Mixxx's controller preferences via `<settings>` in the mapping XML,
    read with `engine.getSetting`, defaults from `RaneOnePlatter.DEFAULTS`. Mixxx 2.5.6 supports it: 13 mappings
    shipped with the Flatpak use `<settings>` (for example `DJ TechTools MIDI Fighter Spectra.midi.xml` under
    `$(flatpak info --show-location org.mixxx.Mixxx)/files/share/mixxx/controllers/`), with `boolean`, `enum`,
    `integer` and `real` options.
- **M8 · Hardware rounds.** Michael runs `HARDWARE-TESTS.md` rounds; the numbers in §3 are measured on the real
  unit; then ears, practice sets, a full rehearsal set.
- **M9 · Upstream.** ESLint clean against Mixxx's config, a manual page, a forum post, a PR to `mixxxdj/mixxx`.
- **Later, separate phase:** Serato ↔ Rane One USB capture on Michael's Windows laptop (USBPcap + Wireshark),
  analyzed on Linux; `rea` + Ghidra only as a last resort. Needed only if the One turns out to need host-side
  motor or display commands.

## 6. The capture session (what `tools/capture-session` walks Michael through)

Before starting: tape a mark on each platter's edge and one on the chassis next to it; motor off; all faders and
knobs at a known position (write it down in the prompt).

1. **Power-on dump:** power the One off, start recording, power it on, wait 10 s.
2. **Census:** every button (press, hold 1 s, release), with and without Shift; every fader and knob end-to-end
   slowly; every pad in every pad mode; both decks (deck switch / layer buttons too).
3. **Platter, motor off, by hand** (each deck): one slow full turn forward, mark to mark, then backward; one fast
   turn each way; ten turns forward counted mark to mark (resolution check: 3600 ticks/rev?); touch and release
   the platter top without turning it; the jog in any shifted or alternate mode.
4. **Platter, motor on** (each deck): start the motor with Play; 60 s untouched at 33; switch to 45, 60 s; hold the
   record still for 5 s while the platter spins underneath, release; a backspin; stop the motor (with the Stop
   Time knob at minimum, then at maximum).
5. **Pitch fader with the motor on:** full sweep slowly. Does the platter speed change, and does MIDI say so?
6. **Shift+Slip** (motor toggle) and anything else in the manual that touches the motor.
7. **Strip search / needle-drop** if present: touch at several positions, release.

Each step's file gets a short `README.md` line: what was done, anything odd.

## 7. Open questions for Michael

- D26 *default*: 33⅓ only (45 rpm needs a host motor command no capture shows), or schedule the D8 USB capture
  phase?
- Round 2 at the hardware (`HARDWARE-TESTS.md`, written in M5-09): when convenient?
