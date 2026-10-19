# Rane One → Mixxx mapping — exploration notes (Phase 1 of the Mixxx program)

- **Date:** 2026-09-17 (Claude, autonomous; Wave 1 item, explored early because it
  cost little). Nothing built yet — this is the "what exists / where to start" pass.
- **Spec:** `spec.md` §7 (A) / §8 Phase 1 · research in `research.md` §1.

## 1. State of the world (verified 2026-09-17)

- **Mixxx ships no Rane One mapping.** `res/controllers/` in `mixxxdj/mixxx` has
  no `Rane*` file (checked via the GitHub API). No public GitHub repo contains one
  either (searched "rane one", "rane-one", "Rane ONE mixxx").
- **Forum threads** (fetched via Discourse raw endpoints — the HTML pages 403 bots):
  - *MIXXX support for RANE ONE controller* (t/24057, 2021): "nobody did it yet";
    maintainers note the **motorized wheels are the unique hard part** — every other
    control is ordinary MIDI. Suggestion: sniff USB traffic while Serato drives it.
  - *The Rane One Project* (t/29696, 2023–24, user djquartz): hybrid
    turntable/controller with **DVS via Serato 7" control vinyl + tonearm kits** on
    Mixxx. Useful nuggets: **audio routing = Main on channels 1–2, Headphone/cue on
    3–4** using Mixxx's internal mixer; Mixxx's phono passthrough works. They
    started a MIDI map but hit "mapping difficulties"; no file was ever posted.
  - *Rane ONE Mapping (Motorized Jog Wheels)* (t/32866, 2025): still nobody; a
    Rane One owner (Matteo) has **captured the MIDI the jogs send while the motor
    runs** and offered to supply data. Maintainer ronso points to the S4 Mk3 motor
    work as the template.
- **The only motor precedent: PR [mixxxdj/mixxx#14872](https://github.com/mixxxdj/mixxx/pull/14872)**
  "[WIP] Traktor Kontrol S4mk3: motors revisited" — **open, unmerged, last touched
  2025-11-01**. Status per author: motors usable for mixing "almost identically to
  Traktor"; code needs major cleanup; it **removed the 20 ms cap on QTimer so
  scripts can drive motors at the sensor rate (2 ms / 500 Hz)** — that core change
  is what any Rane One motor mapping would also need. The S4 is HID; the Rane One is
  MIDI, so the transport differs but the control loop design is reusable.
- Issue #12603 (motorized jog wheels, Denon DN-S3700) is closed with one comment —
  no framework came out of it. Issue #12886 (HID DVS / Phase) is open, 38 comments,
  last activity 2026-03 — the Phase 3 target is still alive.

## 2. A MIDI map already exists — for djay, for the MK2

**[Reign-712/Rane-MKII-djay](https://github.com/Reign-712/Rane-MKII-djay)** (Oct 2025)
is a complete Algoriddim djay `.djayMidiMapping` (plist) for the **Rane One MK2**:
595 control entries. Decoded to
[`reference/rane-one-mk2-djay-midi-map.csv`](./reference/rane-one-mk2-djay-midi-map.csv).
Even though it's for another app and the MK2, it's a **ready-made MIDI dictionary**
— the note/CC numbers are the controller's, not djay's. Highlights:

| Surface | MIDI | Notes |
|---|---|---|
| Deck 1 / Deck 2 basics (load, cue, play/sync, pitch bend, key, slip, reverse, censor) | ch 0 / ch 1, notes 1–18, 43, 70–73, 83; **tempo fader = CC 9** | classic inMusic layout |
| Deck 1 / Deck 2 performance pads (8 big + 4 small, all modes) | ch 4 / ch 5, notes 20–35 (+shift 28–35), mode buttons 0/7/11/12/13; small pads 100–107 | pad **mode selection sent by the hardware** as its own note |
| Loop section | ch 4 / ch 5 notes 52–55, 63, 65 | |
| Mixer (EQ, filter, gain, crossfader, cue) | ch 0/1 CC 22–28; crossfader ch 15 CC 8; EQ kills notes 82/84 | |
| FX section | ch 14/15 notes 81–88, CC 3/4/7; FX select ch 8/9 notes 0–5, 16 | |
| **Platters / "Front Panel Controls"** | ch 14 CC 35, 42, 45, 48, 75–78, 90–93; ch 15 CC 29/30, 72–74 | these are the jog *input* CCs — the relevant ones for scratch mapping |
| "Unknowns" the djay author couldn't place | ch 14 msgType 0 data 0–5 (likely **SysEx/pitch-bend-class** messages), ch 0/1 CC 22–25, 69, 70 | prime suspects for **motor/platter telemetry** |

Caveats: **Michael's unit is the original Rane One, not the MK2.** inMusic usually
keeps the MIDI map across revisions but adds the new stems/FX buttons; expect the
core (decks, pads, mixer, jogs) to match and the FX/stems rows to differ. Verify
with a MIDI monitor before trusting any row. The Serato-side Rane One MIDI
reference is not public.

## 3. Recommended path for Phase 1 (non-motor mapping)

1. **Capture the real map first (1 evening):** plug in the original Rane One on
   Linux, `aseqdump -p "Rane ONE"` (or Mixxx's *Controller → Learning Wizard* with
   the MIDI monitor), press everything, and diff against the MK2 CSV. Save the
   result as `reference/rane-one-original-midi-map.csv`.
2. **Skeleton with the Controller Wizard**, then hand-write a **Components-JS**
   mapping (`Rane-One.midi.xml` + `Rane-One-scripts.js`), modelled on a recent
   inMusic-style mapping in Mixxx (e.g. the Denon MC7000 or Numark NS7-family maps
   share pad-mode conventions). Use `components.Deck`, `HotcueButton`,
   `LoopToggleButton`, `Pot` for EQ/filter, `JogWheelBasic` for the platters
   (scratch on touch, pitch-bend when not touched; vinyl mode via `scratchEnable/
   Tick/Disable`).
3. **Audio:** follow djquartz — Main = 1–2, Cue = 3–4, Mixxx internal mixer.
4. **Motor: explicitly out of scope for v1.** Document the "Unknowns" rows and any
   motor-telemetry you capture; that plus PR #14872's timer change is the Phase 4
   starting point. Ask Matteo (t/32866) for his motor-MIDI captures.
5. **Ship:** post the mapping to the forum's *Controller mappings* category, then
   PR it into `res/controllers/` with the wiki page. This is the 🎯 portfolio artifact.

## 4. Open questions for Michael

- Original Rane One or MK2? (Everything above assumes original; the CSV is MK2.)
- Do you want DVS-with-control-vinyl like djquartz, or controller-only? (Affects
  whether the jog mapping needs a vinyl-mode toggle.)
- Willing to capture MIDI dumps? That's the only step that needs the hardware.
