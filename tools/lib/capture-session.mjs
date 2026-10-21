// The spec §6 capture session as data, plus the README rules: what tools/capture-session asks for, in what order,
// how long each recording is expected to take, and how a step's README line looks. Pure: no I/O.
// Plan: docs/plans/2026-10-19-M2-capture-replay.md, section "Capture session" (D15, D17).

export const GROUPS = [
  { n: 1, title: "Power-on dump" },
  { n: 2, title: "Census" },
  { n: 3, title: "Platter, motor off, by hand" },
  { n: 4, title: "Platter, motor on" },
  { n: 5, title: "Pitch fader with the motor on" },
  { n: 6, title: "Shift+Slip and the motor" },
  { n: 7, title: "Strip search / needle drop" },
];

// The known position the session starts from (spec §6: "write it down in the prompt").
export const BEFORE = `Before you start (spec §6):
  - a tape mark on each platter's edge and one on the chassis next to it
  - motor off on both decks, both platters standing still
  - channel faders down, crossfader centre; EQ, gain and filter knobs at 12 o'clock
  - pitch faders at centre (the detent), 33 selected; source selectors on USB
  - Mixxx, Serato and anything else using the One closed
Nothing is sent to the One: this only records what it sends.`;

// Deck 1's hand and motor prompts, reused for deck 2.
const HAND = {
  slow: ["Platter by hand, slow turns", 0.5, "Deck 1, motor off. Before pressing Enter, align the platter's tape mark with the chassis mark. Then turn the platter slowly one full turn forward, mark to mark (about 5 s), pause, then one full turn backward to the mark. Enter when done."],
  fast: ["Platter by hand, fast turns", 0.25, "Deck 1, motor off. Before pressing Enter, align the platter's tape mark with the chassis mark. Then one fast full turn forward, mark to mark, and one fast full turn backward. Enter when done."],
  ten: ["Platter by hand, ten turns", 0.75, "Deck 1, motor off. Before pressing Enter, align the platter's tape mark with the chassis mark. Then turn forward ten full turns, counting each one mark to mark, and stop exactly on the mark after the tenth. Enter when done."],
  touch: ["Platter top, touch and release", 0.25, "Deck 1, motor off. Touch the platter top and lift your hand five times, without turning it. Enter when done."],
  alt: ["Platter in other jog modes", 0.5, "Deck 1, motor off. Hold Shift and turn the platter a little each way; then any jog-mode button the deck has, turn a little each way, and set it back. Enter when done."],
};
const MOTOR = {
  33: ["Motor on at 33", 1.25, "Deck 1 at 33. Press Enter to start recording, then press Play to start the motor, then hands off. Stops by itself after 65 s.", { seconds: 65 }],
  45: ["Motor on, 33 to 45 and back", 1.4, "Deck 1, motor running at 33. Press Enter; when the bell rings at 5 s, switch to 45 and keep hands off; when it rings at 65 s, switch back to 33. Stops by itself at 75 s, so both switches are in this file. Leave the motor running.",
    { seconds: 75, bells: [[5, "switch to 45 now"], [65, "switch back to 33 now"]] }],
  hold: ["Motor on, record held still", 0.3, "Deck 1: if the motor isn't running at 33, press Play and wait 5 s. Then press Enter, hold the record still for 5 s while the platter spins underneath, release and wait 5 s. Enter when done."],
  backspin: ["Motor on, backspin", 0.3, "Deck 1, motor running at 33: one backspin; let the record run back up to speed and wait 5 s. Enter when done."],
  "stop-min": ["Motor stop, Stop Time at minimum", 0.35, "Deck 1, motor running. Press Enter, then turn the Stop Time knob to minimum, wait 2 s, press Play to stop the motor and wait until the platter stands still. Enter when done."],
  "stop-max": ["Motor stop, Stop Time at maximum", 0.5, "Deck 1, motor stopped. Press Enter, then press Play to start the motor, turn Stop Time to maximum, wait 5 s, press Play to stop it and wait until it stands still. Then set Stop Time back to its position in your setup note. Enter when done."],
};
const deck = (text, d) => d === 1 ? text : text.replaceAll("Deck 1", "Deck 2").replaceAll("deck 1", "deck 2");
const hand = (key, d, extra = false) => {
  const [title, minutes, prompt] = HAND[key];
  return { slug: `hand-d${d}-${key}`, group: 3, title: `${title}, deck ${d}`, minutes, prompt: deck(prompt, d), extra };
};
const motor = (key, d, extra = false) => {
  const [title, minutes, prompt, timing = {}] = MOTOR[key];
  return { slug: `motor-d${d}-${key}`, group: 4, title: `${title}, deck ${d}`, minutes, prompt: deck(prompt, d), extra, ...timing };
};
const pads = (d) => ({
  slug: `census-d${d}-pads`, group: 2, title: `Census, deck ${d} pads`, minutes: 1.4,
  prompt: `Deck ${d} pads: for each pad-mode button in turn (with and without Shift, if Shift selects other modes), press it, then press and release each pad once. Then, in the first pad mode only, each pad once more with Shift held. Enter when done.`,
});
const padsShift = (d) => ({
  slug: `census-d${d}-pads-shift`, group: 2, title: `Census, deck ${d} pads with Shift in the other modes`, minutes: 1.1, extra: true,
  prompt: `Extra. Deck ${d} pads with Shift: for every pad mode except the first, select it, then press and release each pad once with Shift held. Enter when done.`,
});
const pitch = (d) => ({
  slug: `pitch-d${d}`, group: 5, title: `Pitch fader, deck ${d}`, minutes: 0.6,
  prompt: `Deck ${d}${d === 1 ? " (stop deck 2's motor first if it still runs)" : ""}: press Play to start the motor at 33, wait 5 s, move the pitch fader slowly to one end, then to the other end, then back to centre (about 20 s in all), wait 5 s, press Play to stop. Note whether you saw the platter speed change. Enter when done.`,
});

// In the order performed. Durations (minutes) include reading the prompt. The census times are estimates
// (pads: 8 modes × 8 pads at ≈ 1 s a press; buttons ≈ 1.7 s for press, hold 1 s, release). D17 *default* moves
// some recordings to optional extras at the end so the main session is under 25 min.
const ORDER = [
  {
    slug: "power-on", group: 1, title: "Power-on dump", minutes: 1.0, seconds: 10, powerOn: true,
    prompt: "Power the One OFF now (rear power switch). When it is off, press Enter, then power it ON as soon as the screen says `RECORDING: power on now`. Recording stops by itself 10 s after its MIDI port appears.",
  },
  {
    slug: "census-mixer", group: 2, title: "Census, mixer and FX", minutes: 2.5,
    prompt: "Mixer and FX (centre): every button: press, hold 1 s, release; then each again while holding Shift. Every fader and knob slowly from one end to the other and back: crossfader, channel faders, EQs, filters, gains, FX knobs, cue/headphone and master knobs. Enter when done.",
  },
  {
    slug: "census-d1-controls", group: 2, title: "Census, deck 1 controls", minutes: 2.5,
    prompt: "Deck 1 (left): every button: press, hold 1 s, release, then again with Shift held, including the deck switch / layer buttons. Pitch fader and every deck knob end to end slowly. Don't touch the platter. Enter when done.",
  },
  pads(1),
  {
    slug: "census-d2-controls", group: 2, title: "Census, deck 2 controls", minutes: 2.5,
    prompt: "Deck 2 (right): same as deck 1: every button: press, hold 1 s, release, then again with Shift held, including the deck switch / layer buttons. Pitch fader and every deck knob end to end slowly. Don't touch the platter. Enter when done.",
  },
  pads(2),
  hand("slow", 1), hand("fast", 1), hand("ten", 1), hand("touch", 1), hand("alt", 1),
  hand("slow", 2), hand("ten", 2), hand("touch", 2),
  motor(33, 1), motor(45, 1), motor("hold", 1), motor("backspin", 1), motor("stop-min", 1), motor("stop-max", 1),
  motor(33, 2), motor(45, 2),
  pitch(1), pitch(2),
  {
    slug: "motor-toggle", group: 6, title: "Shift+Slip motor toggle and torque switch", minutes: 1.0,
    prompt: "Deck 1: press Shift+Slip, wait 5 s, Shift+Slip again, wait 5 s. Deck 2: the same. Then press Play on deck 1 to start its motor, flip the rear torque switch to the other position and back, and press Play to stop the motor. Note anything the platter did. Enter when done.",
  },
  {
    slug: "strip", group: 7, title: "Strip search", minutes: 0.75,
    prompt: "If the One has a strip search / needle drop (press s to skip if not): on each deck touch it at the left end, the middle and the right end, 1 s each, then slide along it once. Enter when done.",
  },
  // Optional extras (D17 *default*): offered after §6.7, each skippable with s.
  padsShift(1), padsShift(2),
  hand("fast", 2, true), hand("alt", 2, true),
  motor("hold", 2, true), motor("backspin", 2, true), motor("stop-min", 2, true), motor("stop-max", 2, true),
];

export const STEPS = ORDER.map((s, i) => {
  const nn = String(i + 1).padStart(2, "0");
  return { extra: false, ...s, nn, file: `${nn}-${s.slug}.jsonl` };
});

const round2 = (x) => Math.round(x * 100) / 100;
const sum = (steps) => round2(steps.reduce((a, s) => a + s.minutes, 0));

export function totals() {
  const main = STEPS.filter((s) => !s.extra), extras = STEPS.filter((s) => s.extra);
  return {
    groups: GROUPS.map((g) => {
      const steps = main.filter((s) => s.group === g.n);
      return { ...g, count: steps.length, minutes: sum(steps) };
    }),
    main: sum(main), mainCount: main.length, extras: sum(extras), extraCount: extras.length,
  };
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatList() {
  const t = totals();
  const out = [`Capture session: spec §6 in 7 groups, ${plural(t.mainCount, "recording")}, then ${plural(t.extraCount, "optional extra")}.`, ""];
  for (const g of t.groups) out.push(`§6.${g.n} ${g.title}`.padEnd(42) + plural(g.count, "recording").padEnd(14) + `${g.minutes.toFixed(2).padStart(5)} min`);
  out.push(`Total (7 groups)`.padEnd(56) + `${t.main.toFixed(2).padStart(5)} min, plus about 5 min of setup`);
  out.push("", `Optional extras (offered after §6.7; s skips each): ${plural(t.extraCount, "recording")}, ${t.extras.toFixed(2)} min`);
  out.push("", "Recordings:");
  for (const s of STEPS) out.push(`  ${s.file.padEnd(34)} §6.${s.group}${s.extra ? " extra" : "      "}  ${s.minutes.toFixed(2)} min${s.seconds ? `  (stops by itself after ${s.seconds} s)` : ""}`);
  return out.join("\n") + "\n";
}

// YYYY-MM-DD in local time (the session directory's date).
export const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const LABEL = /^[a-z0-9][a-z0-9-]*$/;

const oneLine = (text) => text.replace(/\s+/g, " ").trim();

// One README line per step, written when the step is kept or skipped.
export function stepLine(step, { skipped = false, messages = 0, seconds = 0, dropped = 0, remark = "", note = "" }) {
  const parts = [`\`${step.file}\``, `§6.${step.group} ${step.title}${step.extra ? " (extra)" : ""}`];
  if (skipped) parts.push("skipped");
  else parts.push(`${plural(messages, "message")}, ${seconds.toFixed(1)} s${dropped ? `, dropped ${dropped}` : ""}`);
  if (remark) parts.push(oneLine(remark));
  parts.push(`note: ${oneLine(note) || "-"}`);
  return `- ${parts.join(" · ")}`;
}

export function readmeHeader({ name, date, sha, source, setup }) {
  return [
    `# Capture session ${name}`,
    "",
    "Recorded with `tools/capture-session` (spec §6; docs/plans/2026-10-19-M2-capture-replay.md). Nothing was sent to the One.",
    "",
    `- Date: ${date}`,
    `- Tool: tools/capture-session at ${sha}`,
    `- ${source}`,
    `- Setup: ${oneLine(setup) || "-"}`,
  ].join("\n");
}

const STEP_LINE = /^- `(\d\d-[a-z0-9-]+\.jsonl)` · /;
const STEPS_HEADING = "## Steps";

// Splits a README into its header (everything before "## Steps") and its step lines by file name.
export function parseReadme(text) {
  const at = text.indexOf(`\n${STEPS_HEADING}\n`);
  const header = (at < 0 ? text : text.slice(0, at)).trimEnd();
  const lines = new Map();
  if (at >= 0) {
    for (const line of text.slice(at).split("\n")) {
      const m = STEP_LINE.exec(line);
      if (m) lines.set(m[1], line);
    }
  }
  return { header, lines };
}

// The README with its step lines in session order; lines for files not in STEPS (an older numbering) follow.
export function formatReadme(header, lines) {
  const known = new Set(STEPS.map((s) => s.file));
  const ordered = [...STEPS.filter((s) => lines.has(s.file)).map((s) => lines.get(s.file)),
    ...[...lines].filter(([file]) => !known.has(file)).map(([, line]) => line)];
  return `${header}\n\n${STEPS_HEADING}\n\n${ordered.length ? ordered.join("\n") + "\n" : ""}`;
}
