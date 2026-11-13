# Task: write a platter decoder from a capture

This directory holds `capture.jsonl`, every MIDI message a DJ controller with motorised platters sent to the host
while one deck's platter was moved: turned by hand forwards and backwards, run by its motor, held and stopped. Other
controls may appear in it too. `FORMAT.md` describes the file. Nothing else about the controller is documented: work
out from the capture alone how its platter messages encode motion and time. Use only the files in this directory.

Answer in your reply only. Do not create or edit files and do not run commands. Your reply must contain:

1. exactly one fenced code block, tagged `javascript`, holding one complete ES module (the whole file);
2. after it, a short explanation of the message layout you inferred from the capture: which message carries what,
   how wide each field is, how it wraps, and any special values you found.

The module will be checked by held-out tests of the interface and rules below and by decoding the whole capture.

## The module

Plain JavaScript, an ES module with no imports (not even Node built-ins) and no globals beyond standard JavaScript.
It exports one function, `export function createDecoder(config)`, which returns a decoder for one deck: an object
with the methods `feed(status, d1, d2, hostTimeUs)`, `flush(hostTimeUs)`, `pending()`, `now(hostTimeUs)` and
`stats()`. No method ever throws, whatever it is given.

`feed` takes one MIDI message's three bytes as received (status byte, first data byte, second data byte, as
numbers) and the host time it arrived at, in µs. The decoder reads two messages of its deck: the control change
selected by `config.ccStatus` and `config.cc`, and the pitch bend selected by `config.pbStatus`. A capture record
is fed as its three `bytes` and its `t_us`.

## Samples

`feed` and `flush` return `null` or one sample, a plain object `{ ticks, timer, hostTimeUs }`. A sample has a fourth
key `untrusted: true` only in the case described under "Untrusted samples"; otherwise the key is absent (not
`undefined`, not `false`). No other keys.

- `ticks`: an integer, the platter's cumulative position in encoder ticks. The first CC reads 0. Forward is up.
- `timer`: an integer, the device's cumulative clock in the device's own counts, or `null` when the sample has no
  pitch bend. The first pitch bend is the reference: its sample reads 0. `timer` is a plain running count that is
  never re-based or reset.
- `hostTimeUs`: the CC's host time, on the decoder's clock (see "Host clock").

## Pairing

`PAIR_WINDOW_US` defaults to 2000.

- A CC is held as pending; `feed` does not return it yet.
- A pitch bend whose host time is no more than `PAIR_WINDOW_US` after the pending CC's (exactly 2000 µs still pairs)
  completes it: `feed` returns that CC's sample, with `timer`.
- A CC that arrives while another is pending releases the pending one: `feed` returns it with `timer: null`, and the
  new CC becomes pending.
- A pitch bend with no pending CC is an orphan: dropped (`feed` returns `null`) and counted in `orphanPitchBends`.
- A pitch bend more than `PAIR_WINDOW_US` after the pending CC is dropped and counted as an orphan too, and `feed`
  returns the pending CC with `timer: null`.
- `flush(hostTimeUs)` returns the pending CC with `timer: null` if it is more than `PAIR_WINDOW_US` older than
  `hostTimeUs`; otherwise it returns `null` and keeps it pending. A pitch bend after that is an orphan.
- `pending()` is `true` while a CC is held.

## Timer rules

- Every pitch bend, paired or dropped, moves the device clock on. A dropped pitch bend makes no sample, but its
  delta is added to the running `timer` and its value becomes the reference for the next delta, with every rule
  below applying to it as to a paired one. So the next delta is always taken from the last pitch bend seen, also
  after samples with `timer: null`.
- Some deltas carry no usable elapsed time. For each case below `timer` adds exactly −1 instead of the delta, so
  that sample's timer doesn't rise, and the raw pitch-bend value still becomes the reference. Checked in this
  order; the first that applies wins:
  1. **Device markers.** If the device sends timestamp values that mean something other than elapsed time, a delta
     that is such a marker counts in `markers`, and adds whatever it means (yours to infer from the capture) rather
     than −1. A marker is a marker whatever the host gap.
  2. **Trust gap.** A delta whose host gap since the previous pitch bend (paired or not) is more than
     `TIMER_GAP_MAX_US` (default 20000; exactly 20000 is still trusted) is untrusted: counted in `untrustedTimers`.
  3. **Unwrap error.** A delta of zero (the clock did not advance) within that gap is an unwrap error: counted in
     `timerErrors`. After a longer gap, zero is untrusted (rule 2) instead.
  4. **Taint.** If a pitch bend dropped since the last paired one had an untimed delta (a marker, untrusted or an
     unwrap error), the next paired pitch bend adds −1 (no counter). A paired pitch bend clears the taint.
  5. **Wrap check.** Lost messages can hide a run of the timestamp through its whole range inside the trust gap. A
     delta that passed rules 1 to 4 is untrusted (counted in `untrustedTimers`) when both hold: the host gap since
     the previous pitch bend is at least half the host time the timestamp takes to run through its whole range,
     and its device counts per tick (the delta divided by how far `ticks` moved since the previous pitch bend, in
     absolute value) is `WRAP_JUMP` (default 1.8) times smaller than the previous pitch bend's, or more. The
     check applies only when this delta moved at least one tick and the immediately previous pitch bend's delta
     was timed and moved at least one tick too; otherwise it does not apply.
- Every other delta is timed: `timer` adds it. The first pitch bend has no delta.

## Untrusted samples

A sample with a timer carries `untrusted: true` when its pitch bend's delta was untrusted (rules 2 and 5) or an
unwrap error (rule 3), or when it got its −1 from taint (rule 4) and at least one of the tainting dropped pitch
bends was untrusted or an unwrap error. A marker's sample, or one tainted only by markers, does not carry it. A
sample with `timer: null` never does.

## Host clock

The host time is a wall clock and may step backwards. A host time earlier than the last one seen is not an error:
the decoder adds the step to an offset so its clock carries on from the last value, and counts it in `clockSteps`.
Its clock equals the input until the first step. Pairing, gaps, `flush`, the samples' `hostTimeUs` and `now` all run
on this clock, and `feed`, `flush` and `now` can each step it. Input that is rejected as malformed never moves it.

`now(hostTimeUs)` returns `hostTimeUs` on the decoder's clock, or `null` if it is not a finite number.

## Malformed input

`feed` returns `null`, counts `malformed` and changes no other state when: the status is not an integer 0 to 255;
`d1` or `d2` is not an integer 0 to 127; the status is neither `ccStatus` nor `pbStatus`; it is a CC whose number is
not `config.cc`; or `hostTimeUs` is not a finite number. Only values of type `number` count as numbers (not strings,
BigInts or objects, even ones whose `valueOf` throws). `flush` with a host time that is not a finite number also
returns `null` and counts `malformed`.

## Config

`config` is optional and is never mutated. It is read key by key; a key that is missing or invalid takes its
default, and a config that is not a plain object (`undefined`, `null`, a string, a number, an array), or one whose
property reads throw, means every default. Other keys are ignored, so you may add your own for constants you infer.

| key | valid values | default |
|---|---|---|
| `ccStatus` | integer 0x80 to 0xFF | the status byte of the platter's control change in `capture.jsonl` |
| `cc` | integer 0 to 127 | the platter's control change number in `capture.jsonl` |
| `pbStatus` | integer 0x80 to 0xFF | the status byte of the platter's pitch bend in `capture.jsonl` |
| `PAIR_WINDOW_US` | finite number ≥ 0 | 2000 |
| `TIMER_GAP_MAX_US` | finite number ≥ 0 | 20000 |
| `WRAP_JUMP` | finite number > 0 | 1.8 |

## Stats

`stats()` returns a fresh copy (changing it changes nothing in the decoder) with exactly these keys, all integers
starting at 0: `samples` (samples returned, with or without a timer), `orphanPitchBends`, `nullTimers` (samples
returned with `timer: null`), `markers`, `timerErrors`, `untrustedTimers`, `malformed`, `clockSteps`.

Two decoders share no state.
