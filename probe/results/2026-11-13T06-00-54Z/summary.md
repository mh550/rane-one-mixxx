# Cursor model probe 2026-11-13T06-00-54Z

- Capture given to the models: `probe/fixture/capture.jsonl` (sha256 a63bb10b753b5547c17a64930e83adbbf743920f7fb3a57ec1a2d6e4bdbed64b)
- agent 2026.11.11-b912975: `agent -p --mode ask --trust --output-format json --model <id> "$(cat TASK.md)"`, run from a fresh temp copy of the fixture, 900 s timeout, no retries
- Oracle: `probe/oracle/platter-decoder.test.mjs` (29 tests) on `captures/2026-10-19-quick/platter.jsonl`; proof before any model ran: reference decoder 29/29, empty module 0/29
- Rescored 2026-11-13T07:22:22Z by `probe/run-probe --rescore` from each model's saved stdout.txt, calling no model (previous summary: summary-1.md); oracle proof: reference decoder 29/29, empty module 0/29

| model | outcome | tests passed | seconds | tokens and cost | note |
|---|---|---|---|---|---|
| composer-2.5-fast | answered | 21/29 | 132.2 | usage.inputTokens=41200, usage.outputTokens=18984, usage.cacheReadTokens=276096, usage.cacheWriteTokens=0 | 3 JavaScript blocks, the last scored; 1 other code block(s); first block 20/29 |
