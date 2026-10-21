# Rane One (MK1) mapping for Mixxx: spec

- **Owner:** Michael · **Last updated:** 2026-10-19 · **Status:** night 1 queued (M1–M4)
- Rules for every session: `CLAUDE.md`. Decisions: `docs/decisions.md`. Research: `docs/research/`.

## 1. Goal

Michael plays live events on Mixxx with his Rane One. Every control works, and the motorized platters feel like
Serato: the record turns with the track, a hand on the platter scratches, and letting go hands control back
cleanly. Pitch stays clean while the platter just spins. **Accuracy over features:** a missing feature is fine, a
wobble or a jump in front of a crowd is not.

Nobody has done this before: Mixxx ships no Rane One mapping, and no motorized controller fully works in Mixxx
(see `docs/research/2026-10-19-prior-art.md`).

## 2. How the platters will work (D1 *default*: hybrid)

- **Mixxx is the clock while the platter is "just spinning".** The track plays at the pitch fader's rate.
- The mapping continuously compares the platter's measured speed with the expected speed. When it deviates
  beyond a tolerance (a hand, a nudge, a backspin, the platter stopped), control goes to the platter through
  **absolute position** (`scratch_position`, which did not drift in ronso's comparison in mixxxdj/mixxx#14004;
  check that 2.5.6 has it, otherwise choose the best available control and record why).
- When the platter settles back to the expected speed, control returns to Mixxx's clock without a jump.
- Speed comes from the **controller's own timestamps** (Mixxx gives scripts no host timestamps and polls MIDI
  every 5 ms on Linux), assuming the One sends them like the Rane Twelve and the Numark V7 do. UNVERIFIED.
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

**M4 · Platter core, hypothesis edition.** Built against the Twelve/V7-family format, **marked UNVERIFIED** until
M5 confirms it against real captures (if `captures/` already holds real platter data, use it and say so).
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

- **M5 · Truth.** Check the M4 hypothesis against the captures; correct the decoder; record every surprise.
  Answers: the platter message format and resolution, whether the host can command the motor at all, what Shift+
  Slip, the Stop Time knob and the 33/45 switch send, and the state dump at power-on.
- **M6 · Non-platter mapping.** Every control from the MK1 census: transport, mixer, EQ/filter, pads and their
  modes, loops, FX, shift layers, soft takeover for faders/knobs. A replayed census drives the right Mixxx
  controls (checked in the log).
- **M7 · Platters in Mixxx.** The core wired in: hybrid playback, telemetry behind a debug setting, failure
  fallback. Replays of real captures through Mixxx meet §3 where measurable without hands.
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

- D1: hybrid playback (default) or "the platter is the record"?
- Is there anything you already know feels wrong in Serato that you'd like different here?
