// Stands in for the two repo imports of the held-out test (probe/oracle/platter-decoder.test.mjs is
// tests/platter-decoder.test.mjs with only its import lines changed), so it runs against a module under test.
// probe/run-probe assembles the check directory: this file, the test, the module under test as ./decoder.mjs, and,
// as they were at the commit the oracle is pinned to (ORACLE_REV), tools/lib/jsonl.mjs, tools/lib/midi-parse.mjs and
// captures/2026-10-19-quick/platter.jsonl as ./platter.jsonl.
import * as decoder from "./decoder.mjs";

// The test calls loadPlatter().createDecoder; the module under test exports createDecoder.
export const loadPlatter = () => ({ createDecoder: decoder.createDecoder });
export const plain = (x) => JSON.parse(JSON.stringify(x));
export const QUICK_CAPTURE = new URL("./platter.jsonl", import.meta.url).pathname;
