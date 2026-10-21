// Loads the pure platter core (mapping/rane-one-platter.js) with `vm.runInNewContext` into a context with no
// engine, midi, print, console or require (M4-03). The loader lives in tools/lib/load-platter.mjs so that
// tools/platter-run loads the core the same way the tests do.
export { loadPlatter, PLATTER_JS } from "../../tools/lib/load-platter.mjs";
