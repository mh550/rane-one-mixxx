// Loads the pure platter core (mapping/rane-one-platter.js) with `vm.runInNewContext` into a context with no
// engine, midi, print, console or require (M4-03). The loader lives in tools/lib/load-platter.mjs so that
// tools/platter-run loads the core the same way the tests do.
export { loadPlatter, PLATTER_JS } from "../../tools/lib/load-platter.mjs";

// The real quick capture (deck 1, 33 1/3), and a deep copy as plain JSON: vm objects come from another realm, so
// deepEqual compares them as plain JSON.
export const QUICK_CAPTURE = new URL("../../captures/2026-10-19-quick/platter.jsonl", import.meta.url).pathname;
export const plain = (x) => JSON.parse(JSON.stringify(x));
