# Cursor model probe, round 2 2026-11-17T01-42-03Z

- Round 2: `probe/round2/fixture/` given to the models as is (FORMAT.md sha256 2b1b23012235fb5c50dcc94e7c7646a3706792d9c1c8e673a6b74cef71d972f3, TASK.md sha256 3da9166c36f48d18cf9f837875f94f8f0bc3dc4cb530769c69e14e4f4c9ab146, capture.jsonl sha256 e3eca352cf2607c96f683daa12326220724983357c004ceaf1e5dcafc93fd76b)
- agent 2026.11.11-b912975: `agent -p --mode ask --trust --sandbox enabled --output-format stream-json --stream-partial-output --model <id> "$(cat TASK.md)"`, run from a fresh temp copy of the fixture, 1800 s timeout, 3 call(s) per model, no retries
- Each call: a fresh temp HOME holding only `~/.config/cursor/auth.json` and `~/.cursor/cli-config.json` (removed after the call), environment HOME, LANG, NO_OPEN_BROWSER, PATH, TERM, TMPDIR
- Grader: `probe/round2/grade.mjs` on each call's stdout.txt (probe/round2/facts.json sha256 5229524d1a024ce6dc8050395823f320f65b37b889887374ea4b6442483921f3); proof before any model ran: example reply 9/9, TASK.md's template 0/9
- Rescored 2026-11-17T03:12:15Z by `probe/run-probe --rescore` from each call's saved stdout.txt, calling no model (previous summary: summary-1.md); grader proof: example reply 8/8, TASK.md's template 0/8

| model | call | outcome | score | guess baseline | seconds | tokens and cost | note |
|---|---|---|---|---|---|---|---|
| grok-4.7-high | 1 | error |  |  | 1800.1 |  | timeout after 1800 s; partial reply saved (5478 chars, 0 json block(s)) |
| grok-4.7-high | 2 | error |  |  | 1800.1 |  | timeout after 1800 s; partial reply saved (345 chars, 0 json block(s)) |
| grok-4.7-high | 3 | error |  |  | 1800.1 |  | timeout after 1800 s; partial reply saved (255 chars, 0 json block(s)) |
