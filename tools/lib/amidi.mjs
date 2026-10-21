// Reads `amidi -l` listings. Rows look like "IO  hw:2,0,0  Rane ONE MIDI 1": direction, device, then the name
// (everything after the device column). Card numbers change on replug, so ports are always found by name.

export function parseAmidiList(stdout) {
  const ports = [];
  for (const line of stdout.split("\n").slice(1)) {
    const m = /^\s*(\S+)\s+hw:(\d+),(\d+)(?:,(\d+))?\s+(.*?)\s*$/.exec(line);
    if (m) ports.push({ dir: m[1], hw: `hw:${m[2]},${m[3]}${m[4] === undefined ? "" : `,${m[4]}`}`, card: m[2], dev: m[3], sub: m[4], name: m[5] });
  }
  return ports;
}

// Input ports (direction I or IO) with exactly this name.
export const findInputs = (ports, name) => ports.filter((p) => p.name === name && p.dir.includes("I"));
