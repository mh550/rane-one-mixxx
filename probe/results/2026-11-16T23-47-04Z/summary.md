# Cursor model probe 2026-11-16T23-47-04Z

- Capture given to the models: `probe/fixture/capture.jsonl` (sha256 a63bb10b753b5547c17a64930e83adbbf743920f7fb3a57ec1a2d6e4bdbed64b)
- agent 2026.11.11-b912975: `agent -p --mode ask --trust --sandbox enabled --output-format stream-json --stream-partial-output --model <id> "$(cat TASK.md)"`, run from a fresh temp copy of the fixture, 900 s timeout, 1 call(s) per model, no retries
- Each call: a fresh temp HOME holding only `~/.config/cursor/auth.json` and `~/.cursor/cli-config.json` (removed after the call), environment HOME, LANG, NO_OPEN_BROWSER, PATH, TERM, TMPDIR
- Oracle: `probe/oracle/platter-decoder.test.mjs` (29 tests) on `captures/2026-10-19-quick/platter.jsonl`, pinned at 134a0ef; proof before any model ran: reference decoder 29/29, empty module 0/29

| model | outcome | tests passed | seconds | tokens and cost | note |
|---|---|---|---|---|---|
| composer-2.5-fast | answered | 21/29 | 63.7 | usage.inputTokens=37027, usage.outputTokens=13464, usage.cacheReadTokens=288064, usage.cacheWriteTokens=0 |  |
