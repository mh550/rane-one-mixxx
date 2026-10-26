// A small well-formedness parser for the mapping XML (zero dependencies, D5), enough for its subset: declaration,
// comments, elements, attributes, text. No DTD, CDATA or processing instructions. Moved here from
// tests/mapping-xml.test.mjs (M6-02) so tests/helpers/fake-mixxx.mjs reads the same XML the same way.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, e) =>
  e[0] !== "#" ? ENTITIES[e] : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))));

// Returns the root element as { name, attrs, children, text } (text: the element's own text, decoded, children's
// left out); throws on anything not well-formed.
export function parseXml(src) {
  let i = 0;
  const fail = (why) => { throw new Error(`${why} at offset ${i}`); };
  const NAME = /[A-Za-z_][\w.-]*/y;
  const name = () => { NAME.lastIndex = i; const m = NAME.exec(src) ?? fail("expected a name"); i = NAME.lastIndex; return m[0]; };
  const ws = () => { while (/\s/.test(src[i] ?? "")) i++; };
  const skipMisc = () => {
    for (;;) {
      ws();
      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        if (end < 0 || src.slice(i + 4, end).includes("--")) fail("bad comment");
        i = end + 3;
      } else return;
    }
  };
  const text = (s) => { if (/[<&]/.test(s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, ""))) fail("bad text"); return decode(s); };
  const element = () => {
    if (src[i++] !== "<") fail("expected <");
    const el = { name: name(), attrs: {}, children: [], text: "" };
    for (;;) {
      const before = i;
      ws();
      if (src.startsWith("/>", i)) { i += 2; return el; }
      if (src[i] === ">") { i++; break; }
      if (i === before) fail("expected whitespace before an attribute");
      const key = name();
      ws(); if (src[i++] !== "=") fail("expected =");
      ws(); const q = src[i++]; if (q !== '"' && q !== "'") fail("expected a quote");
      const end = src.indexOf(q, i); if (end < 0) fail("unterminated attribute");
      const value = text(src.slice(i, end));
      if (Object.hasOwn(el.attrs, key)) fail(`duplicate attribute ${key}`);
      el.attrs[key] = value; i = end + 1;
    }
    for (;;) {
      const lt = src.indexOf("<", i); if (lt < 0) fail(`unclosed <${el.name}>`);
      el.text += text(src.slice(i, lt)); i = lt;
      if (src.startsWith("<!--", i)) { skipMisc(); continue; }
      if (src.startsWith("</", i)) {
        i += 2; if (name() !== el.name) fail(`mismatched </…> for <${el.name}>`);
        ws(); if (src[i++] !== ">") fail("expected >");
        return el;
      }
      el.children.push(element());
    }
  };
  if (src.startsWith("﻿")) i = 1;
  if (src.startsWith("<?xml", i)) { const end = src.indexOf("?>", i); if (end < 0) fail("bad declaration"); i = end + 2; }
  skipMisc();
  const root = element();
  skipMisc();
  if (i !== src.length) fail("content after the root element");
  return root;
}

export const all = (el, name) => [...(el.name === name ? [el] : []), ...el.children.flatMap((c) => all(c, name))];
export const child = (el, name) => el.children.find((c) => c.name === name);
