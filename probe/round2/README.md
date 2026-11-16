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

- `fixture/`: what the model gets, copied as is: `capture.jsonl` (census take
  `captures/2026-10-23-census/07-hand-d1-slow.jsonl`, byte for byte), `FORMAT.md`, `TASK.md`.
- `facts.json`: the answer key. `node probe/round2/derive-facts.mjs --write` rebuilds it from the capture, and
  `--check` exits 1 if it is stale. The suite checks it too (`tests/probe-round2.test.mjs`).
- `grade.mjs`: the grader. `examples/correct-reply.md` is a hand-written reply that scores full marks. It is for the
  tests only and must never go into a model's workspace.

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

stdout is one JSON line: `{ "parsed": bool, "facts": [{ "id", "ok", "got", "want" }], "score", "total" }`. `got` and
`want` are keyed by the answer path each check reads. Exit codes: 0 graded (even at score 0), 1 no `json` block
that parses as an object (`parsed: false`, `facts: []`), 2 usage error or an unreadable file. No dependencies, no
network, and no model call.
