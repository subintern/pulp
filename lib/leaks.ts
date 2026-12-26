// Looks for words that should be gone from a saved PDF. It reads every object with its streams
// unpacked, and every letter that a page, a block, a pattern or a stamp draws, seen or not.
// Shares no code with what finds the words (pdf.js) or takes them out (the text engine), so a
// mistake there does not repeat here. Runs in the PDF worker.

import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFObject } from "pdf-lib";

export interface Leak {
  term: string;
  /** reads after "is still" */
  place: string;
  /** the page that draws it, from 1 */
  page?: number;
  /** Find reads it on that page as well */
  seen?: boolean;
}

export interface Leaks {
  leaks: Leak[];
  /** pages with letters the file does not name, or names in two ways */
  unread: number[];
  /** pages with pictures large enough to hold a word */
  pictures: number[];
  /** something in the file could not be unpacked, or an older version is still in it */
  blind: boolean;
}

// --- words ---------------------------------------------------------------------------

const LETTER = /[\p{Alphabetic}\p{N}\u0900-\u0963\u0966-\u0dff]/u;
const UNSEEN = /[\p{Cf}\p{Cc}\u0300-\u036f]/u;
const DIGIT = /[0-9]/;

interface Folded {
  /** the letters and digits, small and without accents */
  letters: string;
  /** what stands before each of them: "-" nothing, "," a comma, " " anything else */
  gaps: string;
}

interface Term extends Folded {
  given: string;
  /** six letters or digits: known by themselves, however they are spaced */
  long: boolean;
  /** found inside a longer word too; ordinary words in a row are not */
  inside: boolean;
}

function fold(text: string): Folded {
  let letters = "";
  let gaps = "";
  let gap = " ";
  for (const c of text.normalize("NFKD")) {
    if (/\s/.test(c)) gap = " ";
    else if (LETTER.test(c)) {
      const small = c.toLowerCase().replace("ς", "σ");
      letters += small;
      gaps += gap.padEnd(small.length, "-");
      gap = "-";
    } else if (!UNSEEN.test(c)) gap = gap === "-" && c === "," ? "," : " ";
  }
  return { letters, gaps };
}

function termOf(given: string, spelled = given): Term {
  const { letters, gaps } = fold(spelled);
  const long = letters.length >= 6;
  return { given, letters, gaps, long, inside: long && (!/\s/.test(given.trim()) || DIGIT.test(letters)) };
}

function holds({ letters, gaps }: Folded, t: Term): boolean {
  const joined = (at: number) => at > 0 && at < letters.length && (gaps[at] === "-" || (gaps[at] === "," && DIGIT.test(letters[at - 1]) && DIGIT.test(letters[at])));
  for (let i = letters.indexOf(t.letters); i >= 0; i = letters.indexOf(t.letters, i + 1)) {
    if (!t.long && [...t.gaps].some((g, k) => k > 0 && (g === "-") !== (gaps[i + k] === "-"))) continue;
    if (t.inside || (!joined(i) && !joined(i + t.letters.length))) return true;
  }
  return false;
}

/** A text as it stands, an address with its %40 decoded, and marked-up text without its tags. */
function readings(text: string): string[] {
  const out = [text];
  if (/%[0-9a-f]{2}/i.test(text)) out.push(new TextDecoder().decode(Uint8Array.from(text.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0))));
  if (/[<&]/.test(text)) out.push(text.replace(/<[^>]*>/g, "").replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, hex ? 16 : 10) || 32))).replace(/&\w+;/g, " "));
  return out;
}

const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
/** The letters a PDF's own one-byte text has where Latin-1 has none, from 0x80. */
const OWN = "•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž\u009f€";

/** Every way the bytes of a text can be meant. */
function texts(b: Uint8Array): string[] {
  const wide = (name: string) => new TextDecoder(name).decode(b).split("\u001b").filter((_, i) => i % 2 === 0).join("");
  if (b[0] === 0xfe && b[1] === 0xff) return [wide("utf-16be")];
  if (b[0] === 0xff && b[1] === 0xfe) return [wide("utf-16le")];
  const own = Array.from(b, (c) => (c >= 0x80 && c <= 0xa0 ? OWN[c - 0x80] : String.fromCharCode(c))).join("");
  return b.some((c) => c > 0x7f) ? [new TextDecoder().decode(b), own] : [own];
}

// --- reading drawing instructions ----------------------------------------------------

class Name {
  constructor(readonly name: string) {}
}
class Op {
  constructor(readonly op: string) {}
}
type Value = number | Uint8Array | Name | Op | Value[] | Map<string, Value>;

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const STOP = new Set([...SPACE, ...[..."()<>[]{}/%"].map((c) => c.charCodeAt(0))]);
const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
const END = new Op("");

/** The values and operators of a page's content or of a letter table, one after the other. */
function* parse(b: Uint8Array): Generator<Value> {
  let at = 0;
  const word = () => {
    const from = at;
    while (at < b.length && !STOP.has(b[at])) at++;
    return latin(b.subarray(from, at));
  };
  const literal = () => {
    const out: number[] = [];
    for (let deep = 1; at < b.length; at++) {
      const c = b[at];
      if (c === 0x5c) {
        const next = String.fromCharCode(b[++at]);
        const octal = /^[0-7]{1,3}/.exec(latin(b.subarray(at, at + 3)))?.[0];
        if (octal) {
          out.push(parseInt(octal, 8) & 255);
          at += octal.length - 1;
        } else if (next === "\r") at += b[at + 1] === 10 ? 1 : 0;
        else if (next !== "\n") out.push(ESCAPES[next] ?? b[at]);
        continue;
      }
      if (c === 0x28) deep++;
      if (c === 0x29 && --deep === 0) break;
      out.push(c);
    }
    at++;
    return Uint8Array.from(out);
  };
  const list = () => {
    const out: Value[] = [];
    for (let v = next(); v !== null && v !== END; v = next()) out.push(v);
    return out;
  };
  const next = (): Value | null => {
    while (at < b.length && (SPACE.has(b[at]) || b[at] === 0x25)) {
      if (b[at] === 0x25) while (at < b.length && b[at] !== 10 && b[at] !== 13) at++;
      else at++;
    }
    if (at >= b.length) return null;
    const c = String.fromCharCode(b[at++]);
    if (c === "(") return literal();
    if (c === "/") return new Name(word().replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
    if (c === "[") return list();
    if (c === "]" || c === ")" || c === "{" || c === "}") return END;
    if (c === ">") {
      if (b[at] === 0x3e) at++;
      return END;
    }
    if (c === "<" && b[at] === 0x3c) {
      at++;
      const all = list();
      const out = new Map<string, Value>();
      for (let i = 0; i + 1 < all.length; i += 2) if (all[i] instanceof Name) out.set((all[i] as Name).name, all[i + 1]);
      return out;
    }
    if (c === "<") {
      const end = b.indexOf(0x3e, at);
      const hex = latin(b.subarray(at, end < 0 ? b.length : end)).replace(/[^0-9a-f]/gi, "");
      at = end < 0 ? b.length : end + 1;
      return Uint8Array.from({ length: Math.ceil(hex.length / 2) }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2).padEnd(2, "0"), 16));
    }
    at--;
    const w = word();
    if (/^[+-]*\.?\d/.test(w)) return parseFloat(w.replace(/^[+-]*(?=[+-])/, "")) || 0;
    if (w === "ID") {
      // a picture written into the page: over its bytes to the end mark
      for (at++; at < b.length; at++) if (b[at] === 0x45 && b[at + 1] === 0x49 && SPACE.has(b[at - 1]) && (at + 2 >= b.length || SPACE.has(b[at + 2]))) break;
      at += 2;
    }
    return new Op(w);
  };
  for (let v = next(); v !== null; v = next()) if (v !== END) yield v;
}

// --- letters -------------------------------------------------------------------------

/** What a font's codes stand for. "\uFFFD" is a letter nobody names. */
interface Font {
  codes: (b: Uint8Array) => number[];
  text: (code: number) => string;
  /** what its other table says, when it has two */
  other: (code: number) => string | undefined;
  sure: (code: number) => boolean;
  /** in letter sizes */
  width: (code: number) => number;
  space: (code: number) => boolean;
  down: boolean;
}

const DIGITS = "zero one two three four five six seven eight nine".split(" ");
const PARTS_OF_LETTERS = /(?<=.)(acute|grave|circumflex|dieresis|tilde|ring|cedilla|caron|macron|breve|ogonek|dotaccent|hungarumlaut|commaaccent|small|superior|inferior|oldstyle)$/;
const JOINED = new Map(
  "AE Æ ae æ OE Œ oe œ germandbls ß Eth Ð eth ð Thorn Þ thorn þ Lslash Ł lslash ł Oslash Ø oslash ø Dcroat Đ dcroat đ dotlessi ı fi fi fl fl ff ff ffi ffi ffl ffl comma , sfthyphen \u00ad".match(/\S+ \S+/g)!.map((pair) => pair.split(" ") as [string, string])
);
const SIGNS = new Set(
  "space nbspace exclam quotedbl numbersign dollar percent ampersand quotesingle quoteright quoteleft parenleft parenright asterisk plus hyphen minus period slash colon semicolon less equal greater question at bracketleft backslash bracketright asciicircum underscore grave braceleft bar braceright asciitilde bullet endash emdash ellipsis quotedblleft quotedblright quotedblbase quotesinglbase guillemotleft guillemotright guilsinglleft guilsinglright cent sterling yen Euro currency section paragraph dagger daggerdbl copyright registered trademark degree plusminus multiply divide mu onehalf onequarter threequarters logicalnot brokenbar ordfeminine ordmasculine periodcentered acute cedilla dieresis macron caron circumflex tilde breve ring ogonek dotaccent hungarumlaut fraction florin perthousand exclamdown questiondown".split(" ")
);
const STANDARD: Record<number, string> = { 0xae: "fi", 0xaf: "fl", 0xe1: "Æ", 0xe8: "Ł", 0xe9: "Ø", 0xea: "Œ", 0xf1: "æ", 0xf5: "ı", 0xf8: "ł", 0xf9: "ø", 0xfa: "œ", 0xfb: "ß" };
const PICTURE_FONT = /symbol|dingbat|wingding|webding|marlett|icon|awesome/i;

/** The letter behind a name in a font's table; accents do not count here. */
function letterNamed(full: string): string | undefined {
  if (full === ".notdef") return "";
  const name = full.replace(/(?<=.)\..*$/, "");
  if (name.length === 1) return name;
  const joined = JOINED.get(name);
  if (joined) return joined;
  if (SIGNS.has(name)) return " ";
  if (DIGITS.includes(name)) return String(DIGITS.indexOf(name));
  const hex = /^(?:uni((?:[0-9A-F]{4})+)|u([0-9A-F]{4,6}))$/.exec(name);
  if (hex) return hex[1] ? hex[1].replace(/.{4}/g, (h) => String.fromCharCode(parseInt(h, 16))) : String.fromCodePoint(Math.min(0x10ffff, parseInt(hex[2], 16)));
  const bare = name.replace(PARTS_OF_LETTERS, "");
  return bare === name ? undefined : letterNamed(bare);
}

const numberOf = (b: Uint8Array) => b.reduce((n, c) => n * 256 + c, 0);

/** A table of codes: what they stand for, and how many bytes each has. */
function tableOf(b: Uint8Array) {
  const text = new Map<number, string>();
  const ids = new Map<number, number>();
  const spaces: { size: number; from: number; to: number }[] = [];
  const wide = (v: Value) => (v instanceof Uint8Array ? (v.length === 1 ? latin(v) : new TextDecoder("utf-16be").decode(v)) : "");
  let held: Value[] = [];
  for (const v of parse(b)) {
    if (!(v instanceof Op)) {
      held.push(v);
      continue;
    }
    const step = v.op.endsWith("char") ? 2 : 3;
    if (/^end(bf|cid)(char|range)$|^endcodespacerange$/.test(v.op))
      for (let i = 0; i + (v.op === "endcodespacerange" ? 1 : step - 1) < held.length; i += v.op === "endcodespacerange" ? 2 : step) {
        const [from, to, third] = held.slice(i, i + 3);
        if (!(from instanceof Uint8Array)) continue;
        const a = numberOf(from);
        if (step === 2) {
          if (v.op === "endbfchar") text.set(a, wide(to));
          else if (typeof to === "number") ids.set(a, to);
          continue;
        }
        if (!(to instanceof Uint8Array)) continue;
        const z = Math.min(numberOf(to), a + 0xffff);
        if (v.op === "endcodespacerange") spaces.push({ size: from.length, from: a, to: numberOf(to) });
        else if (typeof third === "number") for (let c = a; c <= z; c++) ids.set(c, third + c - a);
        else if (Array.isArray(third)) for (let c = a; c <= z; c++) text.set(c, wide(third[c - a]));
        else {
          const first = wide(third);
          for (let c = a; c <= z; c++) text.set(c, first.slice(0, -1) + String.fromCharCode(first.charCodeAt(first.length - 1) + c - a));
        }
      }
    held = [];
  }
  return { text, ids, spaces };
}

type Get = (d: PDFDict | undefined, key: string) => PDFObject | undefined;
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : "");
const number = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

function fontOf(f: PDFDict, get: Get, unpack: (s: PDFRawStream) => Uint8Array | null): Font {
  const list = (o: PDFObject | undefined) => (o instanceof PDFArray ? Array.from({ length: o.size() }, (_, i) => o.lookup(i)) : []);
  const stream = (o: PDFObject | undefined) => (o instanceof PDFRawStream ? unpack(o) : null);
  const kind = nameOf(get(f, "Subtype"));
  const table = tableOf(stream(get(f, "ToUnicode")) ?? new Uint8Array());
  const encoding = get(f, "Encoding");
  const signs = PICTURE_FONT.test(nameOf(get(f, "BaseFont")));
  const widths = new Map<number, number>();
  const named = new Map<number, string | undefined>();
  let codes = (b: Uint8Array) => Array.from(b);
  let missing = 0.5;
  let id = (code: number) => code;
  let symbolic = false;

  if (kind === "Type0") {
    const below = list(get(f, "DescendantFonts"))[0];
    const cid = below instanceof PDFDict ? below : undefined;
    const own = tableOf(stream(encoding) ?? new Uint8Array());
    const spaces = own.spaces.length ? own.spaces : [{ size: 2, from: 0, to: 0xffff }];
    codes = (b) => {
      const out: number[] = [];
      for (let i = 0; i < b.length; ) {
        const fits = spaces.find((s) => {
          const c = numberOf(b.subarray(i, i + s.size));
          return c >= s.from && c <= s.to;
        });
        const size = fits?.size ?? spaces[0].size;
        out.push(numberOf(b.subarray(i, i + size)));
        i += size;
      }
      return out;
    };
    if (own.ids.size) id = (code) => own.ids.get(code) ?? 0;
    // some old tables use the letters themselves as codes
    if (/UCS2|UTF16/.test(nameOf(encoding))) for (let c = 32; c < 0xd800; c++) named.set(c, String.fromCharCode(c));
    missing = (number(get(cid, "DW")) ?? 1000) / 1000;
    const w = list(get(cid, "W"));
    for (let i = 0; i + 1 < w.length; ) {
      const from = number(w[i]) ?? 0;
      const next = w[i + 1];
      if (next instanceof PDFArray) {
        list(next).forEach((x, k) => widths.set(from + k, (number(x) ?? 0) / 1000));
        i += 2;
      } else {
        for (let c = from; c <= Math.min(number(next) ?? 0, from + 0xffff); c++) widths.set(c, (number(w[i + 2]) ?? 0) / 1000);
        i += 3;
      }
    }
  } else {
    const about = get(f, "FontDescriptor");
    const details = about instanceof PDFDict ? about : undefined;
    symbolic = ((number(get(details, "Flags")) ?? 0) & 4) !== 0;
    const matrix = kind === "Type3" ? list(get(f, "FontMatrix")).map(number) : [];
    const unit = Math.abs(matrix[0] || matrix[1] || 0.001);
    missing = (number(get(details, "MissingWidth")) ?? 500) * (kind === "Type3" ? 0 : unit) || 0.5;
    const first = number(get(f, "FirstChar")) ?? 0;
    list(get(f, "Widths")).forEach((x, k) => widths.set(first + k, (number(x) ?? 0) * unit));

    const dict = encoding instanceof PDFDict ? encoding : undefined;
    const base = nameOf(dict ? get(dict, "BaseEncoding") : encoding);
    const program = stream(get(details, "FontFile"));
    const embedded = !!program || !!get(details, "FontFile2") || !!get(details, "FontFile3");
    const inside = program && !base ? [...latin(program).split("eexec")[0].matchAll(/dup\s+(\d+)\s*\/(\S+)\s+put/g)] : [];
    if (inside.length) for (const [, code, name] of inside) named.set(Number(code), letterNamed(name));
    else if (kind !== "Type3" && base !== "MacExpertEncoding" && (base || !embedded || !symbolic)) {
      const upper = base === "WinAnsiEncoding" ? "windows-1252" : base === "MacRomanEncoding" ? "macintosh" : "";
      for (let c = 32; c < 256; c++) named.set(c, c < 127 ? String.fromCharCode(c) : upper ? new TextDecoder(upper).decode(Uint8Array.of(c)) : STANDARD[c]);
    }
    let code = 0;
    for (const x of list(get(dict, "Differences"))) {
      if (x instanceof PDFName) named.set(code++, letterNamed(x.decodeText()));
      else code = number(x) ?? code;
    }
  }

  const told = (code: number) => {
    const t = table.text.get(code);
    return t && !/[\uE000-\uF8FF\uFFFD\0]/.test(t) ? t : undefined;
  };
  const text = (code: number) => told(code) ?? named.get(code) ?? (signs ? " " : "\uFFFD");
  return {
    codes,
    text,
    other: (code) => (told(code) !== undefined ? named.get(code) : undefined),
    sure: (code) => {
      const [a, b] = [told(code), named.get(code)];
      return symbolic || signs || !a || !b || fold(a).letters === fold(b).letters;
    },
    width: (code) => widths.get(id(code)) ?? missing,
    space: (code) => kind !== "Type0" && code === 32,
    down: nameOf(encoding).endsWith("-V"),
  };
}

type Matrix = [number, number, number, number, number, number];
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

interface Letter {
  text: string;
  other?: string;
  /** the code itself, read as a letter */
  code: string;
  sure: boolean;
  /** along the line, where it ends, and across it */
  from: number;
  to: number;
  across: number;
  size: number;
  turn: number;
}

/** The letters as a text: a space where a gap shows, a new line where the next one is elsewhere. */
function lineUp(letters: Letter[], say: (l: Letter) => string): string {
  let out = "";
  let last: Letter | undefined;
  for (const l of letters) {
    if (last) {
      const gap = l.from - last.to;
      if (l.turn !== last.turn || Math.abs(l.across - last.across) > last.size * 0.5 || gap < -last.size * 0.5) out += "\n";
      else if (gap > last.size * 0.15) out += " ";
    }
    out += say(l);
    last = l;
  }
  return out;
}

/** The same letters by where they stand, not by when they were drawn; one drawn twice counts once. */
function byPlace(letters: Letter[]): Letter[] {
  const sorted = letters.toSorted((a, b) => a.turn - b.turn || b.across - a.across);
  const lines: Letter[][] = [];
  for (const l of sorted) {
    const line = lines.at(-1);
    if (line && line[0].turn === l.turn && line[0].across - l.across < line[0].size * 0.3) line.push(l);
    else lines.push([l]);
  }
  return lines.flatMap((line) => line.sort((a, b) => a.from - b.from).filter((l, i) => !i || l.text !== line[i - 1].text || l.from - line[i - 1].from > l.size * 0.1));
}

// --- the file ------------------------------------------------------------------------

/** Values that are never words of the document. */
const NO_WORDS = new Set(["Registry", "Ordering", "CharSet", "FontFamily", "FontName", "BaseFont", "DA", "Indexed", "ID", "Filter", "Type", "Subtype"]);
/** Names somebody chose freely, such as the choices of a form. */
const FREE = new Set(["V", "DV", "AS", "Dest", "N", "D", "R", "Dests"]);
/** Words of the format itself that a visitor may mark as well. */
const OF_THE_FORMAT = new Set(
  "document contents parent private normal length rotate filter subject author creator producer keywords section figure caption artifact action border stream pattern shading properties resources metadata outlines destination position identity helvetica courier times heading paragraph language country creationdate moddate trapped formula reference bibentry blockquote article division annotation annots extends version catalog mediabox cropbox trimbox bleedbox artbox thumbnail duration transition function domain encode decode matrix coords background visible printing export layout header footer pagination attached column columns weight stretch flags height ascent descent colorspace interpolate intent".split(" ")
);
const PARTS = new Map([
  ["Outlines", "in a bookmark"],
  ["AcroForm", "in a form field"],
  ["StructTreeRoot", "in the text for screen readers"],
  ["JavaScript", "in a script"],
  ["JS", "in a script"],
  ["Dests", "in a link target"],
  ["OCProperties", "in a layer name"],
  ["PageLabels", "in a page label"],
  ["Metadata", "in the document properties"],
  ["PieceInfo", "in data left by another program"],
]);
const NOTES = new Map([
  ["Link", "a link"],
  ["Widget", "a form field"],
  ["Stamp", "a stamp"],
  ["FreeText", "a text box"],
]);

/** `seen` is the text Find reads on each page. */
export async function leaks(bytes: Uint8Array, words: string[], seen: string[]): Promise<Leaks> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  const { context } = doc;
  const terms = words.flatMap((w) => (/[\u0590-\u08ff]/.test(w) ? [termOf(w), termOf(w, [...w].reverse().join(""))] : [termOf(w)])).filter((t) => t.letters.length > 2);
  const long = terms.filter((t) => t.long);
  const known = seen.map(fold);
  const found: Leak[] = [];
  const unread = new Set<number>();
  const pictures = new Set<number>();
  let blind = false;

  const look = (text: string, place: string, among = terms, page?: number) => {
    if (!among.length || text.length < 3) return;
    for (const reading of page ? [text] : readings(text)) {
      const folded = fold(reading);
      for (const t of among) if (holds(folded, t) && !found.some((f) => f.term === t.given && f.place === place)) found.push({ term: t.given, place, ...(page && { page, seen: !!known[page - 1] && holds(known[page - 1], t) }) });
    }
  };
  /** Bytes that are no text, for words written out in them. */
  const lookRaw = (b: Uint8Array, place: string) => {
    const all = latin(b).replaceAll("\0", "").toLowerCase();
    for (const t of long) if (all.includes(t.given.trim().toLowerCase()) && !found.some((f) => f.term === t.given)) found.push({ term: t.given, place });
  };
  const get: Get = (d, key) => d?.lookup(PDFName.of(key));
  const unpack = (s: PDFRawStream) => {
    let out: Uint8Array | null = null;
    try {
      const parms = get(s.dict, "DecodeParms");
      const how = parms instanceof PDFArray ? Array.from({ length: parms.size() }, (_, i) => parms.lookup(i)) : [parms];
      if (!how.some((p) => p instanceof PDFDict && (number(get(p, "Predictor")) ?? 1) > 1)) out = s.dict.has(PDFName.of("Filter")) ? decodePDFRawStream(s).decode() : s.contents;
    } catch {
      // said by `blind`
    }
    if (!out) blind = true;
    return out;
  };

  const fonts = new Map<PDFObject, Font>();
  /** Everything one page, block, pattern or letter shape draws. */
  const draws = (b: Uint8Array, resources: PDFDict | undefined, place: string, page: number) => {
    const under = (kind: string, name: string) => {
      const all = get(resources, kind);
      return all instanceof PDFDict ? get(all, name) : undefined;
    };
    const letters: Letter[] = [];
    let now = { ctm: [1, 0, 0, 1, 0, 0] as Matrix, font: undefined as Font | undefined, size: 0, apart: 0, words: 0, stretch: 1, lead: 0, rise: 0 };
    const kept: (typeof now)[] = [];
    let [line, at]: Matrix[] = [now.ctm, now.ctm];
    const move = (x: number, y: number) => (at = line = times([1, 0, 0, 1, x, y], line));
    const show = (s: Uint8Array) => {
      const f = now.font;
      if (!f) return;
      for (const code of f.codes(s)) {
        const m = times(times([now.size * now.stretch, 0, 0, now.size, 0, now.rise], at), now.ctm);
        const [ux, uy] = f.down ? [-m[2], -m[3]] : [m[0], m[1]];
        const unit = Math.hypot(ux, uy) || 1;
        const width = f.down ? 1 : f.width(code);
        const from = (m[4] * ux + m[5] * uy) / unit;
        letters.push({ text: f.text(code), other: f.other(code), code: String.fromCharCode(code & 0xffff), sure: f.sure(code), from, to: from + width * unit, across: (m[5] * ux - m[4] * uy) / unit, size: Math.hypot(m[2], m[3]) || 1, turn: Math.round((Math.atan2(uy, ux) * 180) / Math.PI) });
        const step = width * now.size + now.apart + (f.space(code) ? now.words : 0);
        at = times(f.down ? [1, 0, 0, 1, 0, -step] : [1, 0, 0, 1, step * now.stretch, 0], at);
      }
    };
    const picture = () => {
      const [a, c, e, g] = now.ctm;
      if (page && Math.min(Math.hypot(a, c), Math.hypot(e, g)) > 6 && Math.max(Math.hypot(a, c), Math.hypot(e, g)) > 20) pictures.add(page);
    };
    const saying = (v: Value): void => {
      if (v instanceof Uint8Array) texts(v).forEach((t) => look(t, "in the text for screen readers"));
      else if (Array.isArray(v)) v.forEach(saying);
      else if (v instanceof Map) v.forEach(saying);
    };
    let held: Value[] = [];
    for (const v of parse(b)) {
      if (!(v instanceof Op)) {
        held.push(v);
        if (v instanceof Name) look(v.name, place, long);
        else if (v instanceof Map) saying(v);
        continue;
      }
      const n = (i: number) => (typeof held[i] === "number" ? held[i] : 0);
      const matrix = (): Matrix => [n(0), n(1), n(2), n(3), n(4), n(5)];
      const last = held.at(-1);
      switch (v.op) {
        case "q": kept.push({ ...now }); break;
        case "Q": now = kept.pop() ?? now; break;
        case "cm": now.ctm = times(matrix(), now.ctm); break;
        case "BT": at = line = [1, 0, 0, 1, 0, 0]; break;
        case "Tf": {
          const f = held[0] instanceof Name ? under("Font", held[0].name) : undefined;
          if (f instanceof PDFDict && !fonts.has(f)) fonts.set(f, fontOf(f, get, unpack));
          now.font = f && fonts.get(f);
          now.size = n(1);
          break;
        }
        case "Tc": now.apart = n(0); break;
        case "Tw": now.words = n(0); break;
        case "Tz": now.stretch = n(0) / 100; break;
        case "TL": now.lead = n(0); break;
        case "Ts": now.rise = n(0); break;
        case "TD": now.lead = -n(1); // falls through
        case "Td": move(n(0), n(1)); break;
        case "Tm": at = line = matrix(); break;
        case "T*": move(0, -now.lead); break;
        case '"': [now.words, now.apart] = [n(0), n(1)]; // falls through
        case "'": move(0, -now.lead); // falls through
        case "Tj": if (last instanceof Uint8Array) show(last); break;
        case "TJ":
          for (const x of Array.isArray(last) ? last : []) {
            if (x instanceof Uint8Array) show(x);
            else if (typeof x === "number") at = times(now.font?.down ? [1, 0, 0, 1, 0, (-x / 1000) * now.size] : [1, 0, 0, 1, (-x / 1000) * now.size * now.stretch, 0], at);
          }
          break;
        case "Do": {
          const x = last instanceof Name ? under("XObject", last.name) : undefined;
          if (x instanceof PDFRawStream && nameOf(get(x.dict, "Subtype")) === "Image") picture();
          break;
        }
        case "ID": picture(); break;
      }
      held = [];
    }
    if (!letters.length) return;
    for (const order of [letters, byPlace(letters)]) {
      look(lineUp(order, (l) => l.text), place, terms, page || undefined);
      if (letters.some((l) => l.other !== undefined && l.other !== l.text)) look(lineUp(order, (l) => l.other ?? l.text), place, terms, page || undefined);
      look(lineUp(order, (l) => l.code), place, long, page || undefined);
      if (page && /\p{L}\uFFFD|\uFFFD\p{L}|\uFFFD{3}/u.test(lineUp(order, (l) => (l.sure ? l.text : "\uFFFD")))) unread.add(page);
    }
  };

  // every object once, those that hang on a page first, those that nothing points at last
  const done = new Set<PDFObject>();
  const visit = (start: PDFObject | undefined, name: string, where: string, page: number, resources?: PDFDict, note = false) => {
    const next: [PDFObject | undefined, string, string, string][] = [[start, name, "", where]];
    while (next.length) {
      const [value, key, above, place] = next.pop()!;
      const o = value instanceof PDFRef ? context.lookup(value) : value;
      if (!o || done.has(o)) continue;
      if (o instanceof PDFString || o instanceof PDFHexString) {
        const b = o.asBytes();
        if (!NO_WORDS.has(key) && !/^D:\d/.test(latin(b.subarray(0, 3)))) texts(b).forEach((t) => look(t, place));
      } else if (o instanceof PDFName) {
        if (!NO_WORDS.has(key)) look(o.decodeText(), place, FREE.has(key) ? terms : long.filter((t) => !OF_THE_FORMAT.has(t.letters)));
      } else if (o instanceof PDFArray) {
        done.add(o);
        const inner = nameOf(o.size() ? o.get(0) : undefined) === "Indexed" ? "Indexed" : key;
        for (const x of o.asArray()) next.push([x, inner, above, place]);
      } else if (o instanceof PDFDict || o instanceof PDFRawStream) {
        done.add(o);
        const dict = o instanceof PDFDict ? o : o.dict;
        const signature = dict.has(PDFName.of("ByteRange"));
        for (const [k, v] of dict.entries()) {
          const name = k.decodeText();
          look(name, place, FREE.has(key) && o === dict ? terms : long.filter((t) => !OF_THE_FORMAT.has(t.letters)));
          const value = signature && name === "Contents" ? context.lookup(v) : undefined;
          // the certificate in a signature names who signed
          if (value instanceof PDFHexString || value instanceof PDFString) look(latin(value.asBytes()).replaceAll("\0", "").replace(/\p{Cc}/gu, " "), place);
          else if (name !== "Parent") next.push([v, name, key, note ? place : (PARTS.get(name) ?? place)]);
        }
        if (o instanceof PDFRawStream) stream(o, key, above, place, page, resources);
      }
    }
  };
  const stream = (s: PDFRawStream, key: string, above: string, place: string, page: number, resources?: PDFDict) => {
    const has = (k: string) => s.dict.has(PDFName.of(k));
    if (nameOf(get(s.dict, "Subtype")) === "Image" || key === "Thumb") {
      if (/DCT|JPX/.test(String(s.dict.get(PDFName.of("Filter"))))) lookRaw(s.contents, "in the details of a picture");
      return;
    }
    if (/^(FontFile\d?|ToUnicode|Encoding|CIDToGIDMap|CIDSet)$/.test(key) || ["Length1", "FunctionType", "ShadingType", "N"].some(has)) return;
    if (key === "Contents" && !has("BBox")) return; // drawn with its page
    const b = unpack(s);
    if (!b) return;
    if (nameOf(get(s.dict, "Subtype")) === "Form" || has("BBox") || above === "CharProcs") {
      const own = get(s.dict, "Resources");
      draws(b, own instanceof PDFDict ? own : resources, page ? (/ on page /.test(place) ? place : `on page ${page}`) : place, page);
    } else texts(b).forEach((t) => look(t.replaceAll("\0", ""), place));
  };

  const pages = doc.getPages().map((p) => p.node);
  pages.forEach((p) => done.add(p)); // a link to a page is no part of the page it stands on
  for (const [i, p] of pages.entries()) {
    const annots = get(p, "Annots");
    for (const a of annots instanceof PDFArray ? annots.asArray() : []) {
      const d = context.lookup(a);
      visit(a, "Annots", `in ${(d instanceof PDFDict && NOTES.get(nameOf(get(d, "Subtype")))) || "a comment"} on page ${i + 1}`, i + 1, p.Resources(), true);
    }
  }
  for (const [i, p] of pages.entries()) {
    const resources = p.Resources();
    const contents = get(p, "Contents");
    const parts = (contents instanceof PDFArray ? contents.asArray() : [contents]).flatMap((c) => {
      const s = c && context.lookup(c);
      return s instanceof PDFRawStream ? [unpack(s) ?? new Uint8Array(), Uint8Array.of(10)] : [];
    });
    const all = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    parts.reduce((n, b) => (all.set(b, n), n + b.length), 0);
    draws(all, resources, `on page ${i + 1}`, i + 1);
    const hidden = `in the hidden data of page ${i + 1}`;
    visit(resources, "Resources", hidden, i + 1, resources);
    for (const [k, v] of p.entries()) {
      const name = k.decodeText();
      if (name !== "Parent") visit(v, name, PARTS.get(name) ?? hidden, i + 1, resources);
    }
  }
  visit(context.trailerInfo.Info, "Info", "in the document properties", 0);
  visit(doc.catalog, "Root", "in the hidden data of the file", 0);
  for (const [, o] of context.enumerateIndirectObjects()) visit(o, "", "in a part of the file that nothing shows", 0);

  // what stands between the objects, without the table of their places
  const raw = latin(bytes);
  if (raw.indexOf("startxref") !== raw.lastIndexOf("startxref")) blind = true;
  for (const part of raw.split("endobj")) {
    const next = part.search(/\d+ \d+ obj\b/);
    look((next < 0 ? part : part.slice(0, next)).replace(/\d{10} \d{5} [nf]/g, ""), "in a part of the file that nothing shows", long.filter((t) => !OF_THE_FORMAT.has(t.letters)));
  }
  return { leaks: found, unread: [...unread], pictures: [...pictures], blind };
}
