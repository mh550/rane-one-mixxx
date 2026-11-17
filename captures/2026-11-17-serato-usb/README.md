# Capture session 2026-11-17-serato-usb

D8 phase 1, Phase 0 (D36): the USB traffic between Serato DJ Pro and the One, recorded with Wireshark + USBPcap on
Michael's Windows laptop. Observation only. Nothing is sent to the One except what Serato itself sends. The
session name is the planning date; write the recording date below.

What it should settle: spec A2 (can the host command the motor?) and D26 (what Serato sends for 45 rpm). The key
idea: while Serato has the One open, the capture holds **both directions**. Serato's commands go OUT, and the
platter's own tick stream comes IN (CC 6 + pitch bend, 3600 ticks/rev, spec A1). So one take shows a command and
the speed change it causes, side by side.

- Date recorded:
- Laptop / Windows version:
- Wireshark version / USBPcap version:
- Serato DJ Pro version (Help → About):
- Rane One Windows driver version (Settings → Apps, or Device Manager):
- One firmware version (if Serato shows it):
- USBPcap interface (USBPcap1, 2, …) and the One's device address before take 00 / after take 00:
- Where Serato's 33/45 setting lives (menu path):
- Setup: Stop Time knob at 12 o'clock, torque switch Low (as in the census), reverse off on both decks, pitch
  faders at the centre detent, Range at Serato's default, tape marks on both platters. Change if you like, but
  write down what you used:

## Rules for this session

- **Decline any firmware update** Serato offers for the One. It would change the device under study, and it is a
  firmware write. If one is offered, decline it and note it on the take.
- Nothing from Serato's install folder goes into this folder, only `.pcapng` files and this README.
- Capture **only the One**: untick "Capture from all devices connected" (below). Don't type anything private on
  the laptop while a capture runs. If the selection is wrong, a USB keyboard's keystrokes would land in the file.
- If something looks like a licence or unlock exchange, just note it. It is not studied (D36).

## Before you start (about 15 minutes)

1. Install Wireshark and tick the **USBPcap** component in its installer. Reboot afterwards (USBPcap is a filter
   driver).
2. Windows Sound settings: make the laptop's own speakers and microphone the **default** devices, not the One.
   Then Windows won't stream audio to the One outside Serato, and the captures stay smaller.
3. Make a silent test track: a 10-minute, 48 kHz, 16-bit stereo WAV of silence. In Audacity: Generate → Silence →
   600 s, then File → Export → WAV. This keeps commercial music out of the raw captures, and silence compresses.
   Add it to Serato's library.
4. In Serato: both decks set to **33⅓**. Change no other setting during the session except where a take says so.
5. Close Serato. Plug in and power on the One.
6. Make a working folder, e.g. `C:\captures\2026-11-17-serato-usb\` with a `raw\` subfolder.
7. Open Wireshark. On the start screen, click the gear next to each `USBPcapN` until the device tree shows the One
   ("Rane ONE", or a USB Composite Device with Audio and MIDI children). In that interface's options:
   - **untick** "Capture from all devices connected";
   - **tick only the One** in the tree;
   - **tick** "Capture from newly connected devices" (take 00 needs it);
   - tick "Inject already connected devices descriptors into capture data" if your version has it;
   - leave the snapshot length at its default (full packets).
   Write the interface name and the address into the header above.

**The marker.** Before any action you take **on the laptop** (a click in Serato), double-tap **Shift on the One**.
Shift is note 50 on ch 16 (census), it does nothing on its own, and it puts a timestamp in the capture right before
the click. It only shows while Serato is open, because nothing reads the One's MIDI otherwise.

**The stopwatch check** (only where a take says so, when Serato is closed and nothing reads the ticks): time
10 turns of the tape mark. 33⅓ rpm = **18.0 s**, 45 rpm = **13.3 s**.

**After every take:** stop the capture, File → Save As → `raw\NN-name.pcapng` (pcapng), and fill in its note
below. Expect about 100+ MB per minute while Serato runs (that is the audio stream). Keep takes short.

## Takes

Each take changes one thing. Deck 1 unless the name says otherwise. "Playing" = silent track loaded and Play
pressed on the One, platter spinning.

- `00-enumerate.pcapng` · Serato **closed**. Start the capture, unplug the One's USB cable, wait 5 s, plug it back,
  wait 20 s, stop. Gets the USB descriptors (interfaces, endpoints) plus whatever Windows and the Rane driver send
  at plug-in, without Serato. **Check before going on:** the file should contain GET DESCRIPTOR responses with
  idVendor 0x1cc5, idProduct 0x0022. If it doesn't, the wrong USBPcap interface was chosen: fix it and redo.
  Then reselect the One in the tree, since its address may have changed after the replug.
  · note:
- `01-serato-launch.pcapng` · Serato closed, platters stopped. Start the capture, launch Serato, wait until it
  shows the One connected, then 20 s more, stop. The "handshake" and Serato's initial state push.
  · note:
- `02-idle.pcapng` · Serato open, silent track loaded on both decks, both paused, platters stopped. 30 s, touch
  nothing. The baseline of what Serato sends with nothing happening (LEDs, polling).
  · note:
- `03-play-hardware.pcapng` · Play on the One, 15 s spinning, Play again, wait until the platter stops + 5 s. Does
  Play travel One → Serato → One as a motor command, or does the One start its own motor?
  · note:
- `04-play-software.pcapng` · The same, but start and stop deck 1 **from the laptop** (Serato's on-screen play
  button), marker before each click. **Write down whether the platter spins.** If it does, the host commands the
  motor (A2 = yes).
  · note:
- `05-speed-stopped.pcapng` · Deck 1 paused, platter stopped. Marker, set deck 1 to **45**, 10 s; marker, back to
  **33**, 10 s. Is a speed change sent at once, or only when the motor starts?
  · note:
- `06-speed-spinning.pcapng` · **The key take.** Deck 1 playing at 33, 15 s; marker, set **45**, 20 s; marker,
  set **33**, 20 s; Play to stop. Did you see the platter speed up and slow down?
  · note:
- `07-speed-spinning-d2.pcapng` · Take 06 on **deck 2**: how a command picks its deck.
  · note:
- `08-start-at-45.pcapng` · Before starting the capture, set deck 1 to 45 (platter stopped). Capture: Play, 15 s,
  Play, wait until stopped + 5 s. Stop the capture, then set deck 1 back to 33. Does the start carry the speed?
  · note:
- `09-pitch-range.pcapng` · Deck 1 playing. Slow pitch-fader sweep top → bottom → centre (about 20 s), press
  Range, sweep again, Range, sweep again (as in census take 23). Does Serato command the speed as the fader moves,
  or does the One follow its own fader? Write down the ranges Serato showed.
  · note:
- `10-hold.pcapng` · Deck 1 playing. Hold the platter still for 3 s, release, 5 s; three times.
  · note:
- `11-nudge.pcapng` · Deck 1 playing. Push the platter edge forward about a quarter turn, three times; then drag
  it back, three times; 3 s apart.
  · note:
- `12-stop-time.pcapng` · Deck 1 playing. Stop Time knob to **minimum**, Play to stop, wait stopped + 3 s, Play to
  start, 10 s; knob to **maximum**, Play to stop, wait stopped + 3 s. Knob back to 12 o'clock afterwards. Is the
  brake Serato's command or the One's own?
  · note:
- `13-reverse.pcapng` · Deck 1 playing. The deck's reverse pad (the one from census take 18's note) on, 5 s, off,
  5 s; twice. Does Serato command the motor to reverse?
  · note:
- `14-motor-off.pcapng` · Deck 1 paused. Shift+Slip (motor-off mode), Play, 10 s, Play, Shift+Slip again (motor
  back on). Is the motor mode Serato's or the One's?
  · note:
- `15-quit-at-45.pcapng` · Set deck 1 to 45, Play, 10 s. Then quit Serato **with the platter still spinning**.
  Keep capturing 20 s after Serato is gone, then stop. Any shutdown command lands here. **After stopping the
  capture:** stopwatch check (10 turns), then Play on the One to stop it, Play to start it, and stopwatch check
  again. Does the One keep 45 without Serato?
  · note:
- Note only, no capture: with Serato still closed, power the One off and on, press Play, stopwatch check. Does
  the speed survive a power cycle? Afterwards, open Serato and set both decks back to 33.
  · note:

## Strip the audio and land the takes

The raw files hold the isochronous audio stream, so they stay on the laptop. The repo gets each take without its
isochronous packets (D36), plus the raw files' SHA-256. In PowerShell, from the working folder:

```powershell
$ts = "C:\Program Files\Wireshark\tshark.exe"
Get-ChildItem raw\*.pcapng | ForEach-Object {
  & $ts -r $_.FullName -Y "usb.transfer_type != 0x00" -w $_.Name
  (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() + "  raw/" + $_.Name
} | Out-File raw-sha256.txt -Encoding ascii
```

Check that each stripped take holds only the One (one bus and address, plus address 0 during take 00's plug-in):

```powershell
Get-ChildItem *.pcapng | ForEach-Object {
  $_.Name; & $ts -r $_.Name -T fields -e usb.bus_id -e usb.device_address | Sort-Object -Unique
}
```

If any take shows another device, leave that take out and say so in its note.

Then copy this README (with your notes), `raw-sha256.txt` and the stripped `NN-*.pcapng` files (not `raw\`) into
`captures/2026-11-17-serato-usb/` in the repo. The folder's `.gitignore` keeps `raw/` out if you commit from a
laptop clone. From the repo:

```sh
git add captures/2026-11-17-serato-usb
git commit -m "captures: Serato USB takes (D36 phase 0)"
git push
```

Keep the raw folder on the laptop until the analysis is done.

## Analysis (on Linux, after the takes land)

Not part of the recording. The desktop has no `tshark` (2026-11-17). Either Michael installs it (`wireshark-cli`
or `tshark`, which needs sudo), or a zero-dependency pcapng reader goes into `tools/`. Then: list the OUT transfers
per take against take 02's baseline, find what appears only around the markers in 05–08, and match it to the speed
change in the IN tick stream. Findings go to `docs/research/2026-11-xx-serato-usb.md`, each citing its take.
