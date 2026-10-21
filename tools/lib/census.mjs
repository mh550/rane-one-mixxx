// The census: M2 JSONL records → one row per control (the MK1 MIDI map CSV), and its diff against the MK2 djay map.
// Pure: records in, rows out; tools/census does the files.
// Spec: docs/plans/2026-10-19-M2-capture-replay.md, section "Census".

export const HEADER = ["control", "status", "channel", "number", "min", "max", "sends_on_release",
  "pair_14bit_msb", "pair_14bit_lsb", "shift", "source_file"];
export const DIFF_HEADER = ["diff", "status", "channel", "number", "mk1_control", "mk2_section", "mk2_keypaths", "same_kind"];
export const MK2_HEADER = ["section", "djay_keyPath", "channel", "data", "msgType", "extra"];

// Kind of a channel message: status nibble (hex, no channel), label, whether it has a number.
const KIND = {
  on: ["90", "note", true], off: ["90", "note", true], pat: ["A0", "pat", true], cc: ["B0", "cc", true],
  pc: ["C0", "pc", false], cp: ["D0", "cp", false], pb: ["E0", "pb", false],
};
const MK2_STATUS = { 1: "90", 3: "B0", 0: null }; // msgType 0: djay's "Unknowns", kind not known
const PAIR_SHARE = 0.9; // of the rarer CC's messages that must sit next to the other one

const isRelease = (r) => r.type === "off" || (r.type === "on" && r.value === 0);

// Sort key shared by the census and the diff: channel, then number (empty first), then status.
function byPlace(a, b) {
  return a.channel - b.channel || (a.number ?? -1) - (b.number ?? -1) || (a.status < b.status ? -1 : a.status > b.status ? 1 : 0);
}

// Finds the 14-bit pairs of one channel's message stream (one file): CC n (0–31) and CC n+32 count as a pair when
// ≥ 90 % of the rarer one's messages sit directly next to one of the other on that channel (on a tie, of each).
// Returns, per pair MSB number, { lsb, counts, adjacent, values }. The values msb << 7 | lsb follow the stream's
// order: MSB first, unless LSB→MSB neighbours outnumber MSB→LSB ones or, on a tie (a capture stopped mid-pair), are
// closer in time, as the two halves of one value are. In MSB-first order each LSB completes a value with the last MSB
// (so LSB-only updates count), in LSB-first order each MSB with the last LSB; a half that comes before any of the
// other completes nothing (a capture opening mid-pair).
function findPairs(stream) {
  const count = new Map();
  for (const r of stream) if (r.type === "cc") count.set(r.d1, (count.get(r.d1) ?? 0) + 1);
  const is = (r, n) => r?.type === "cc" && r.d1 === n;
  const pairs = new Map();
  for (const [msb, nMsb] of count) {
    const lsb = msb + 32;
    if (msb > 31 || !count.has(lsb)) continue;
    const nLsb = count.get(lsb);
    const rarer = nMsb === nLsb ? [msb, lsb] : [nMsb < nLsb ? msb : lsb];
    const adjacent = (n) => {
      const other = n === msb ? lsb : msb;
      return stream.filter((r, i) => is(r, n) && (is(stream[i - 1], other) || is(stream[i + 1], other))).length;
    };
    if (!rarer.every((n) => adjacent(n) >= PAIR_SHARE * count.get(n))) continue;
    let msbFirst = 0, lsbFirst = 0, msbGap = 0, lsbGap = 0;
    for (let i = 1; i < stream.length; i++) {
      const gap = stream[i].t_us - stream[i - 1].t_us;
      if (is(stream[i - 1], msb) && is(stream[i], lsb)) {
        msbFirst++;
        msbGap += gap;
      }
      if (is(stream[i - 1], lsb) && is(stream[i], msb)) {
        lsbFirst++;
        lsbGap += gap;
      }
    }
    const lsbLeads = lsbFirst !== msbFirst ? lsbFirst > msbFirst : lsbGap < msbGap;
    const [lead, last] = lsbLeads ? [lsb, msb] : [msb, lsb];
    const values = [];
    let held = null;
    for (const r of stream) {
      if (is(r, lead)) held = r.value;
      else if (is(r, last) && held !== null) values.push(lead === msb ? (held << 7) | r.value : (r.value << 7) | held);
    }
    pairs.set(msb, { lsb, counts: [nMsb, nLsb], rarer: rarer[0], adjacent: adjacent(rarer[0]), values });
  }
  return pairs;
}

// sources: [{ file, records }] with records in time order. opts.shift: { ch, note } (1-based channel); the Shift
// note counts as up at the start of each file. opts.log(text) hears each 14-bit pair decision.
// → rows sorted by channel, number (empty first), status; numbers are numbers, empty cells null.
export function census(sources, { shift = null, log = () => {} } = {}) {
  const groups = new Map();
  const group = (key, init) => {
    if (!groups.has(key)) groups.set(key, { ...init, values: [], runs: new Map(), files: new Set(), held: new Set(), releases: 0 });
    return groups.get(key);
  };
  for (const { file, records } of sources) {
    const channels = new Map();
    for (const r of records) {
      if (r.ch === null) continue; // SysEx and system messages: no row
      if (!channels.has(r.ch)) channels.set(r.ch, []);
      channels.get(r.ch).push(r);
    }
    // Shift state before each message, in file order.
    const held = new Map();
    if (shift) {
      let down = false;
      for (const r of records) {
        held.set(r, down);
        if ((r.type === "on" || r.type === "off") && r.ch === shift.ch && r.d1 === shift.note) down = !isRelease(r);
      }
    }
    for (const [ch, stream] of channels) {
      const pairs = findPairs(stream);
      const lsbOf = new Map([...pairs.keys()].map((m) => [m + 32, m]));
      for (const r of stream) {
        const [status, label, numbered] = KIND[r.type];
        let number = numbered ? r.d1 : null;
        const pairMsb = r.type === "cc" ? (pairs.has(r.d1) ? r.d1 : lsbOf.get(r.d1)) : undefined;
        if (pairMsb !== undefined) number = pairMsb;
        // A pair's row has its own key: CC n alone in another file stays a row of its own.
        const g = group(`${ch}/${status}/${number}${pairMsb !== undefined ? "/pair" : ""}`, {
          control: numbered ? `${label} ch${ch} ${number}` : `${label} ch${ch}`, status, channel: ch, number,
          pair: pairMsb !== undefined ? [pairMsb, pairMsb + 32] : null,
        });
        g.files.add(file);
        if (shift) g.held.add(held.get(r));
        if (pairMsb !== undefined) continue; // values come from the pair
        if (!g.runs.has(file)) g.runs.set(file, []);
        g.runs.get(file).push(r.value);
        if (label === "note") {
          if (isRelease(r)) g.releases++;
          else g.values.push(r.value);
        } else g.values.push(r.value);
      }
      for (const [msb, p] of pairs) {
        groups.get(`${ch}/B0/${msb}/pair`).values.push(...p.values);
        log(`${file} ch${ch}: CC ${msb}/${p.lsb} taken as a 14-bit pair (CC ${msb} ×${p.counts[0]}, CC ${p.lsb} ×${p.counts[1]}; ` +
          `${p.adjacent} of ${p.rarer === msb ? p.counts[0] : p.counts[1]} of CC ${p.rarer} adjacent)`);
      }
    }
  }
  const rows = [];
  for (const g of groups.values()) {
    let sendsOnRelease = false;
    if (g.status === "90") sendsOnRelease = g.releases > 0;
    else if (g.status === "B0" && !g.pair) {
      // Alternation is judged within each file: a file may start on either setting.
      const runs = [...g.runs.values()];
      const settings = new Set(runs.flat());
      sendsOnRelease = settings.size === 2 && settings.has(0) && runs.every((vals) => vals.every((v, i) => i === 0 || v !== vals[i - 1]));
    }
    rows.push({
      control: g.control, status: g.status, channel: g.channel, number: g.number,
      min: g.values.length ? g.values.reduce((a, b) => Math.min(a, b)) : null,
      max: g.values.length ? g.values.reduce((a, b) => Math.max(a, b)) : null,
      sends_on_release: sendsOnRelease,
      pair_14bit_msb: g.pair ? g.pair[0] : null, pair_14bit_lsb: g.pair ? g.pair[1] : null,
      shift: shift ? (g.held.size === 2 ? "both" : String([...g.held][0])) : null,
      source_file: [...g.files].sort().join(";"),
    });
  }
  return rows.sort(byPlace);
}

const csvField = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvLine = (cells) => cells.map(csvField).join(",") + "\n";

// Rows (objects with the header's keys) → CSV text, "#" comment lines first.
export function formatCsv(header, rows, comments = []) {
  return comments.map((c) => `# ${c}\n`).join("") + csvLine(header) + rows.map((r) => csvLine(header.map((h) => r[h]))).join("");
}

// CSV text (RFC 4180: quotes, doubled quotes, commas and newlines inside quotes) → array of string arrays.
// A final newline ends the last record; it does not start an empty one.
export function parseCsv(text) {
  const table = [];
  let row = [], field = "", quoted = false, i = 0;
  while (i < text.length) {
    const c = text[i++];
    if (quoted) {
      if (c === '"' && text[i] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i] === "\n") i++;
      row.push(field); table.push(row); row = []; field = "";
    } else field += c;
  }
  if (quoted) throw new Error("CSV ends inside a quoted field");
  if (field !== "" || row.length) { row.push(field); table.push(row); }
  return table;
}

// A census CSV (as formatCsv writes it, "#" lines first) → rows as census() returns them. Throws Error("line n: …").
export function readCensusCsv(text) {
  const lines = text.split("\n");
  let skipped = 0;
  while (lines[0]?.startsWith("#")) { lines.shift(); skipped++; }
  const table = parseCsv(lines.join("\n"));
  if (!table.length || table[0].join() !== HEADER.join()) throw new Error(`line ${skipped + 1}: header must be ${HEADER.join(",")}`);
  return table.slice(1).map((r, i) => {
    const where = `line ${skipped + i + 2}`;
    if (r.length !== HEADER.length) throw new Error(`${where}: ${r.length} fields, not ${HEADER.length}`);
    const c = Object.fromEntries(HEADER.map((h, j) => [h, r[j]]));
    const int = (k, nullable) => {
      if (nullable && c[k] === "") return null;
      if (!/^\d+$/.test(c[k])) throw new Error(`${where}: ${k} must be a whole number (got ${JSON.stringify(c[k])})`);
      return Number(c[k]);
    };
    if (!["true", "false"].includes(c.sends_on_release)) throw new Error(`${where}: sends_on_release must be true or false`);
    return {
      control: c.control, status: c.status, channel: int("channel"), number: int("number", true),
      min: int("min", true), max: int("max", true), sends_on_release: c.sends_on_release === "true",
      pair_14bit_msb: int("pair_14bit_msb", true), pair_14bit_lsb: int("pair_14bit_lsb", true),
      shift: c.shift === "" ? null : c.shift, source_file: c.source_file,
    };
  });
}

// The MK2 djay map's table (header first) → groups { status, channel (1-based), number, section, keypaths },
// rows with the same channel/data/msgType collapsed. Throws Error("line n: …") on anything unexpected.
export function readMk2(table) {
  if (!table.length || table[0].join() !== MK2_HEADER.join()) {
    throw new Error(`header must be ${MK2_HEADER.join(",")} (got ${(table[0] ?? []).join(",")})`);
  }
  const groups = new Map();
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    if (r.length !== MK2_HEADER.length) throw new Error(`line ${line}: ${r.length} fields, not ${MK2_HEADER.length}`);
    const [section, keyPath, channel, data, msgType] = r;
    const int = (s, max, name) => {
      if (!/^\d+$/.test(s) || Number(s) > max) throw new Error(`line ${line}: ${name} must be 0..${max} (got ${JSON.stringify(s)})`);
      return Number(s);
    };
    const ch = int(channel, 15, "channel") + 1;
    const number = int(data, 127, "data");
    if (!Object.hasOwn(MK2_STATUS, msgType)) throw new Error(`line ${line}: msgType must be 0, 1 or 3 (got ${JSON.stringify(msgType)})`);
    const key = `${ch}/${number}/${msgType}`;
    if (!groups.has(key)) groups.set(key, { status: MK2_STATUS[msgType], channel: ch, number, sections: [], keypaths: [] });
    const g = groups.get(key);
    if (!g.sections.includes(section)) g.sections.push(section);
    if (keyPath !== "" && !g.keypaths.includes(keyPath)) g.keypaths.push(keyPath);
  });
  return [...groups.values()].map((g) => ({
    status: g.status, channel: g.channel, number: g.number, section: g.sections.join("|"), keypaths: g.keypaths.join("|"),
  }));
}

// Census rows × MK2 groups → diff lines (objects with DIFF_HEADER's keys), sorted like the census. A pair
// matches on its MSB or LSB number. A census row matching nothing is `only-mk1`, an MK2 group matching nothing
// `only-mk2`, and each match is one `both` line (so a row can appear more than once).
export function diffCensus(rows, mk2) {
  const out = [];
  const matched = new Set();
  for (const g of mk2) {
    const hits = rows.filter((r) => r.channel === g.channel && r.number !== null &&
      (r.number === g.number || r.pair_14bit_lsb === g.number));
    for (const r of hits) {
      matched.add(r);
      out.push({ diff: "both", status: r.status, channel: g.channel, number: g.number, mk1_control: r.control,
        mk2_section: g.section, mk2_keypaths: g.keypaths, same_kind: g.status === null ? "unknown" : String(g.status === r.status) });
    }
    if (!hits.length) {
      out.push({ diff: "only-mk2", status: g.status, channel: g.channel, number: g.number, mk1_control: null,
        mk2_section: g.section, mk2_keypaths: g.keypaths, same_kind: null });
    }
  }
  for (const r of rows) {
    if (matched.has(r)) continue;
    out.push({ diff: "only-mk1", status: r.status, channel: r.channel, number: r.number, mk1_control: r.control,
      mk2_section: null, mk2_keypaths: null, same_kind: null });
  }
  const text = (d) => [d.diff, d.mk1_control ?? "", d.mk2_keypaths ?? ""].join("\n");
  return out.sort((a, b) => byPlace({ ...a, status: a.status ?? "" }, { ...b, status: b.status ?? "" }) ||
    (text(a) < text(b) ? -1 : text(a) > text(b) ? 1 : 0));
}
