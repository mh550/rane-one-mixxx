# Mixxx + DVS Program — Research

_Compiled 2026-09-17 from three parallel research passes (Rane One mapping, MWM
Phase / DIY DVS, Mixxx DVS+HID+latency). Sources inline._

**Headline:** the three ideas are a matched set. The blocker that stalled the
official Mixxx HID-DVS effort is that **Phase's protocol is proprietary** — which
is exactly the problem a **DIY open device** dissolves, because you'd own both
ends. Build the open device + the open Mixxx path together.

---

## 1. Rane One controller mapping (idea #2)

- **Hardware/protocol:** premium **motorized** controller (7.2" platters,
  high/low torque), built for Serato DJ Pro. Interface is **MIDI-class over USB**
  (not vendor HID like NI). Jog rotation, faders, buttons, pads are all MIDI;
  pads have a User Pad Mode for custom MIDI. [rane.com/one](https://www.rane.com/one/) · [Serato quickstart](https://support.serato.com/hc/en-us/articles/10173643861007-RANE-ONE-Quickstart-Guide)
- **Mixxx mapping system:** MIDI XML (`.midi.xml`) + optional JavaScript, with
  **Components-JS** helpers; a **Controller Wizard** auto-generates skeletons.
  Community mappings live in `res/controllers/` and the Discourse forum. [MIDI format wiki](https://github.com/mixxxdj/mixxx/wiki/Midi-Controller-Mapping-File-Format) · [Components-JS](https://github.com/mixxxdj/mixxx/wiki/Components-JS)
- **Status: no Rane One mapping ships with Mixxx.** Active but unresolved forum
  effort exists ([Rane One Motorized Jog thread](https://mixxx.discourse.group/t/rane-one-mapping-motorized-jog-wheels/32866), [The Rane One Project](https://mixxx.discourse.group/t/the-rane-one-project/29696)). Basic
  controls + jog *input* map as normal MIDI; **driving the motor is the open
  problem** — no confirmed working motorized mapping.
- **Motor is the hard 20%:** Rane doesn't publish the outbound platter
  position/velocity command protocol; Serato drives it via a proprietary
  handshake → must be **reverse-engineered from USB captures**. Mixxx has **no
  general motor-output framework** — the *only* precedent is the **Traktor Kontrol
  S4 MK3 "Haptic Drive"** (extended HID, **experimental, off by default**,
  `UseMotors=true`, with hardware-wear warnings). Tracking issue [#12603 "motorized
  jog wheels"](https://github.com/mixxxdj/mixxx/issues/12603). [S4 MK3 manual](https://manual.mixxx.org/2.4/en/hardware/controllers/native_instruments_traktor_kontrol_s4_mk3.html)
- **Verdict:** "no motorized-platter controller is fully mapped in Mixxx" is
  **essentially accurate** (S4 MK3 is a partial, experimental caveat). Split the
  work: **(A) full non-motor mapping = very doable, immediately useful**; **(B)
  motor drive = hard reverse-engineering R&D.**

---

## 2. MWM Phase & DIY stylus-free DVS (idea #3)

- **How Phase works:** each remote is an **IMU** (3-axis accel + dual gyro) that
  drops over the platter spindle and tracks rotation angle/speed/direction (no
  stylus, no timecode groove); an **LED marker** aids a visual/index reference.
  Wireless is a **proprietary 2.4 GHz RF** link (explicitly not Bluetooth), ~**5 ms**
  latency, ~10 h battery. [djtechtools NAMM'18](https://djtechtools.com/2018/01/25/phase-looks-replace-dvs-timecode-wireless-vinyl-tracking-namm-2018/) · [B&H eXplora](https://www.bhphotovideo.com/explora/pro-audio/news/control-your-dvs-dj-setup-wirelessly-with-the-mwm-phase)
- **Receiver output — two modes:** (1) **legacy analog** = RCA out carrying a
  **synthesized timecode audio signal** into any DVS soundcard → universal
  (Serato/Traktor/rekordbox/Mixxx); (2) **HID digital** = single USB, direct data
  to software, "twice as fast" — but **only where the vendor added support**
  (Serato, then **rekordbox 7.2.16 in July 2026**). [djtechtools HID](https://djtechtools.com/2020/01/17/phase-to-get-rid-of-the-need-for-audio-cables-in-forthcoming-update-for-serato-users/) · [rekordbox HID](https://hollywooddj.com/blogs/2025/phase-dj-rekordbox-hid-mode)
- **Sensing trade-offs:** IMU gyro integration nails **relative** speed/direction
  (great for pitch + scratch) but **drifts** on **absolute** track position
  (consumer MEMS ~10–100°/h). Magnetometers are **poisoned by the platter motor's
  magnetism**. Optical encoders give true absolute index but need a fixed
  reference ring (defeats "drop-on" simplicity). **→ absolute position / drift is
  THE central risk.** [Mixxx DVS internals Pt.1](https://mixxx.org/news/2021-11-21-dvs-internals-pt1/)
- **What DJ software accepts:** **Model A — audio timecode (libxwax):** decode a
  control tone from line-in (Serato ~1 kHz LFSR, Traktor 2.5 kHz). A DIY device can
  **synthesize this audio** to control ANY DVS unmodified — the no-permission path.
  **Model B — HID data stream:** per-vendor, proprietary, needs software support.
  [xwax timecoder.c](https://github.com/xwax/xwax/blob/master/timecoder.c) · [Mixxx DVS Pt.3](https://mixxx.org/news/2025-08-27-dvs-internals-pt3/)
- **DIY landscape:** **no public teardown/reverse-engineering of Phase** found.
  Adjacent DIY is ESP32 jog-wheels (AS5600 encoder + BLE-MIDI, [harddiskjogwheel](https://github.com/joycamp/harddiskjogwheel)) — MIDI jog, **not** timecode/DVS. No known open project synthesizing DVS timecode from an IMU → **greenfield**.
- **PoC BOM (~$50–70, two-node):** ESP32-S3 ($8–12) + **BNO085** sensor-fusion IMU
  ($18–25, on-chip fusion → clean rotation vector, avoids hand-tuned Kalman) +
  ESP-NOW/nRF24 wireless + small DAC/USB-audio for timecode out + LiPo. [Adafruit BNO085](https://www.adafruit.com/product/4754)
- **Verdict:** PoC is **moderate** difficulty; motion capture is a
  weekend-to-few-weekends; the hard 20% is motion→DVS. **Pragmatic path: synthesize
  xwax-decodable timecode audio** (works everywhere immediately). Reserve HID as a
  stretch tied to idea #4.

---

## 3. HID-DVS in Mixxx + latency (idea #4)

- **Current DVS:** timecode-audio only, decoded by bundled **xwax/libxwax**
  (`lib/xwax/timecoder.c`); Mixxx side in **`src/engine/vinylcontrol/`**
  (`VinylControlXwax`, processor, `enginevinylsoundemu`). Formats: Serato CV02/2.5,
  Traktor MK1, MixVibes V2 (**Traktor MK2 unsupported**). [Vinyl Control wiki](https://github.com/mixxxdj/mixxx/wiki/Vinyl-Control)
- **HID-DVS is genuinely UNIMPLEMENTED.** Open, confirmed, unassigned issue
  **[#12886 "Add HID support for Phase DJ vinyl control hardware"](https://github.com/mixxxdj/mixxx/issues/12886)** (Feb 2024). Maintainers want "an experienced but
  not necessarily core developer" and need hardware + protocol specs from MWM —
  **Phase's protocol is proprietary → the blocker.** No PR/progress.
- **HID path today:** Mixxx HID has no semantic mapping format; devices are parsed
  in JS via `incomingData(data,length)`, and high-rate jog already drives
  scratching (`engine.scratchEnable/Tick/Disable`). So a position stream *could*
  conceptually ride HID, but a real DVS input wants a **native C++ HID→VinylControl
  bridge**, not scripting. [HID Mapping wiki](https://github.com/mixxxdj/mixxx/wiki/Hid-Mapping)
- **Latency:** dominated by the **audio buffer round-trip** for timecode decode
  (manual recommends **<10 ms** buffer for DVS). A **data/HID stream bypasses audio
  decode entirely → the biggest available latency win.** Config tuning (buffers) is
  low-hanging ([#16077](https://github.com/mixxxdj/mixxx/issues/16077)); the real fix rides with HID-DVS.
- **Contribution:** C++/Qt + CMake; coordinate on **Zulip** + GitHub; per-feature
  branches, every commit builds. [CONTRIBUTING.md](https://github.com/mixxxdj/mixxx/blob/main/CONTRIBUTING.md)
- **Verdict:** substantial (multi-week) native feature. But note the unlock ↓.

---

## 4. The unifying insight (why these three belong together)

- Issue #12886 stalled because **Phase's protocol is closed**. A **DIY device gives
  you an OPEN protocol on both ends** — so you can implement Mixxx HID-DVS against a
  reference device you fully control, and potentially **close #12886 with an open
  reference implementation** the maintainers currently lack. That's a real OSS
  contribution *and* a strong portfolio/job artifact (electronics + DSP + C++).
- **Two software sub-paths for the DIY device:**
  - **Pragmatic (MVP):** IMU → **synthesize timecode audio** → works in Mixxx/
    Serato **today**, zero core changes. Proves the concept.
  - **Ambitious (payoff):** IMU → **HID data stream** → implement Mixxx HID-DVS
    (#4) → **lower latency than timecode**, cleaner, and community-valuable.
- **Central technical risk across #3/#4:** absolute-position drift. Mitigations:
  optical/index re-anchor per revolution, an LED/Hall index mark, or accept
  relative-only behavior (fine for pitch + scratch, weak for absolute cueing).
