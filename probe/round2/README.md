# Model probe, round 2: a findings note graded on capture facts

**What it measures:** whether a model can read the platter protocol off a capture: which messages carry what, field
widths, signedness and direction, wrap behaviour, the special timer values and what they mean, the device clock
rate, and delivery problems (unpaired messages, a burst whose host times mean nothing), each backed by line numbers.
`facts.json` holds only what the capture itself settles; each fact cites its lines.

**Why it differs from round 1** (`docs/research/2026-11-13-cursor-model-probe.md`): round 1 scored a decoder module
against the decoder's unit tests. Most of those tests checked the interface `TASK.md` spelled out, which every model
passed, and the ones that split the models checked conventions the capture can't settle (the ±64 CC-step boundary,
what a marker adds to the running timer). Round 2 asks for no code. It grades facts, and an evidence line counts only
if that line really shows the fact. Conventions are left out.

## Files

- `fixture/`: what the model gets: `capture.jsonl`, `FORMAT.md`, `TASK.md`. `capture.jsonl` is census take
  `captures/2026-10-23-census/07-hand-d1-slow.jsonl` row for row, with each row's `value` key removed and the rest
  unchanged (raw `bytes`, `t_us`, and the `type`, `ch`, `d1`, `d2` split of the bytes). The census tool derives `value`
  for a pitch bend as `d1 + 128 * d2`, so it handed the model the timer's width and byte order, and the format note
  had to explain it. Without it the capture alone has to show both, so byte order (`low_data_byte`) is graded now.
- `facts.json`: the answer key. `node probe/round2/derive-facts.mjs --write` rebuilds the fixture capture from the
  census take and the key from the fixture, and `--check` exits 1 if either is stale. The suite checks both too
  (`tests/probe-round2.test.mjs`).
- `grade.mjs`: the grader. `examples/correct-reply.md` scores full marks and `examples/guess-reply.md` is the
  guess-only baseline (below). Both are hand-written for the tests and must never go into a model's workspace.

## Reading a score

Each fact counts only if the capture shows it, and a fact whose answer is the default guess (MIDI's 7-bit data byte,
a signed position, values that rise, no unpaired message) is grouped with an answer that needs reading the capture,
so it doesn't score alone. `examples/guess-reply.md` read lines 1 and 2, guessed every default and recalled 3600
counts a turn and a 64 × 44.1 kHz clock: it scores **2 of 8** (`messages`, and `timer-rate` through the recalled
clock; 1 of 8 without it). Before the regrouping the same answers scored 11 of 18. `facts.json`'s `guessBaseline`
and the grader's output carry the number: read a score against it, not against zero. A guess that also cites line 3
(the first step of −1) would add `position-motion` through the recalled 3600.

An evidence line counts only if it shows its fact distinctly, not if it is merely a line of the right kind. J is the
host-time jitter, the 99th percentile of |host gap − change ÷ clock| over the timed changes, rounded up to 0.1 ms
(1 ms here). Shares of the capture's 14 854 lines:

| Fact | Accepted line | Share (was) |
| --- | --- | --- |
| timer unsigned | a change matching its host gap within J, the gap at least half the timer's span plus J, so host time alone rules out any signed change; a change right after a special one counts too, never a special change itself | 8.8 % (20.5 %) |
| timer wraps at the top (unscored, below) | the raw value drops, the change matches its host gap within J, the gap at most half the span minus J, so the value can't have fallen by the drop | 1.6 % (21.2 %) |
| position wraps | the wrap itself, each way | 0.2 % each |
| position signed | a step of −1 | 25.0 % (new; grouped with the turn count) |

`facts.json`'s notes give the counts. The special changes are read the way the reply's own
`timer.change_is_signed.value` says (16383 if unsigned, −1 if signed), so a reply that flips its signedness without
rewriting them loses both facts.

**`timer-range` is reported but not scored** (`"scored": false` in `facts.json`, with its `unscoredReason`), so the
total is 8. `TASK.md` asks for "the line of the first message after it passed", which read literally is line 4, the
first raw drop, inside the burst; and the accepted wrap set is narrow: 241 lines, while about 1 600 more show a raw
drop whose rise fits the host gap and whose fall misses it by more than J. The task text can't change while models
run against it. The grader still grades the fact and prints its verdict with `scored: false`; `score` and `total`
leave it out. To count it again once a round words the question so it can be scored, take it out of `UNSCORED` in
`derive-facts.mjs` and rerun `--write`.

## The clock tolerance

`timer-rate` accepts the clock within ±5 % of the measured 2 822 275 counts/s: the smallest whole percent that takes
in every honest estimate, computed in `derive-facts.mjs`. Host time strays up to about 1 ms from device time per
message, so short estimates scatter: every stretch of 200 lines or more inside the timed runs gives −2.46 % to
+2.51 %, and the mean and median of the per-message ratios change ÷ host gap give +4.53 % and +1.61 % (the mean is
biased high by the short gaps). The old ±0.5 % failed 25 of 66 honest 200-line windows. The wrong readings stay
outside, and derive-facts throws if one ever falls in: a falling timer (+18.8 % summed, +6.9 % median ratio, +64 %
mean ratio), a signed change (−97 %, or −21 % summing magnitudes), the bytes swapped (+11 %), 1 MHz, 3 MHz (+6.3 %),
64 × 48 kHz (+8.8 %), 32 × 48 kHz. Inside: 2.8 MHz and 2 822 400 (64 × 44.1 kHz), which a reply can recall rather
than measure; the fact also needs the timer's direction, which a falling reading gets wrong.

## Runner interface

Give the model a fresh copy of `fixture/` as its workspace and `fixture/TASK.md`'s text as the prompt (read-only,
like round 1). Then save its output and grade it:

```sh
node probe/round2/grade.mjs <reply-file>
```

`<reply-file>` can be the raw reply text, the Cursor CLI's stdout with `--output-format json` (its `result` is used),
or its stdout with `--output-format stream-json` (the last `result` event, or else the assistant text segments joined
with no separator). The answer is the last fenced block tagged `json`. A fence that starts mid-line after prose
counts.

stdout is one JSON line: `{ "parsed": bool, "facts": [{ "id", "ok", "scored", "got", "want" }], "score", "total",
"guessBaseline" }`, where `score` and `total` count only the facts with `scored: true` (every fact gets a verdict) and
`guessBaseline` is the guess-only reply's score out of the same `total`. `got` and
`want` are keyed by the answer path each check reads. Exit codes: 0 graded (even at score 0), 1 no `json` block
that parses as an object (`parsed: false`, `facts: []`), 2 usage error or an unreadable file. No dependencies, no
network, and no model call.
