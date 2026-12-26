// Where the words are. One reading of each page, shared by find, redaction, the
// proof after a redaction and text editing.

import type { PageViewport } from "pdfjs-dist";
import { openDoc } from "@/lib/doc";
import { loadPdfjs } from "@/lib/pdf";

/** A box as fractions of the page as shown, from the top left. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Piece {
  start: number;
  str: string;
  font: string;
  family: string;
  /** how wide the PDF draws it, in thousandths of the letter size */
  wide: number;
  /** where each character starts, 0..1; only after exactWords() */
  ends?: number[];
  /** baseline start, direction and up vector, in fractions of the page */
  o: [number, number];
  along: [number, number];
  up: [number, number];
  /** the same letters were already printed here: how some PDFs fake bold */
  again: boolean;
}

/** Text a page carries in a comment, form field or link. */
export interface Held {
  /** reads after "in" */
  kind: "a comment" | "a form field" | "the hint of a form field" | "the name of a form field" | "a link" | "an attached file";
  text: string;
  /** a visitor sees it on the page or in the comment */
  shown: boolean;
  /** stands on the page itself: what was typed into a field or a text box */
  typed: boolean;
  /** null: nothing on the page to mark */
  box: Box | null;
}

export interface PageWords {
  text: string;
  pieces: Piece[];
  held: Held[];
  /** the page as shown, in points */
  width: number;
  height: number;
  exact?: Promise<void>;
}

export interface Hit {
  page: number; // from 1
  text: string;
  boxes: Box[];
  /** its characters in the page's text; words in a comment, field or link have none */
  span?: [number, number];
}

const read = new WeakMap<File, Map<number, Promise<PageWords>>>();

export function pageWords(file: File, page: number): Promise<PageWords> {
  let pages = read.get(file);
  if (!pages) read.set(file, (pages = new Map()));
  let words = pages.get(page);
  if (!words) pages.set(page, (words = readPage(file, page)));
  return words;
}

async function readPage(file: File, page: number): Promise<PageWords> {
  const pdfjs = await loadPdfjs();
  const pg = await (await openDoc(file)).getPage(page);
  const vp: PageViewport = pg.getViewport({ scale: 1 });
  const [{ items, styles }, notes] = await Promise.all([pg.getTextContent(), pg.getAnnotations()]);
  const pieces: Piece[] = [];
  let text = "";
  let end: { x: number; y: number; wide: number } | null = null;
  const printed = new Map<string, [number, number][]>(); // where each piece stands
  for (const it of items) {
    if (!("str" in it)) continue;
    const t = it.transform as number[];
    const size = Math.hypot(t[0], t[1]) || 1;
    if (it.str) {
      // PDFs often leave the space between two pieces out: put it back
      const [dx, dy, ux, uy] = end ? [t[4] - end.x, t[5] - end.y, t[0] / size, t[1] / size] : [0, 0, 1, 0];
      const gap = Math.abs(dy * ux - dx * uy) < size * 0.5 ? dx * ux + dy * uy : 0;
      // the same when the piece stands to the left of the last one
      const before = end && gap < 0 ? -gap - end.wide - it.width : 0;
      const places = printed.get(it.str) ?? [];
      if (!places.length) printed.set(it.str, places);
      const again = !!it.str.trim() && places.some(([x, y]) => Math.hypot(x - t[4], y - t[5]) < size * 0.15);
      places.push([t[4], t[5]]);
      if ((gap > size * 0.15 || before > size * 0.15 || again) && !/\s$/.test(text) && !/^\s/.test(it.str)) text += " ";
      const d = pdfjs.Util.transform(vp.transform, t) as number[];
      const run = Math.hypot(d[0], d[1]) || 1;
      pieces.push({
        start: text.length,
        str: it.str,
        font: it.fontName,
        wide: (it.width / size) * 1000,
        family: styles[it.fontName]?.fontFamily ?? "sans-serif",
        o: [d[4] / vp.width, d[5] / vp.height],
        along: [((d[0] / run) * it.width) / vp.width, ((d[1] / run) * it.width) / vp.height],
        up: [d[2] / vp.width, d[3] / vp.height],
        again,
      });
      text += it.str;
      end = { x: t[4] + (t[0] / size) * it.width, y: t[5] + (t[1] / size) * it.width, wide: it.width };
    }
    if (it.hasEOL) text += "\n";
  }
  return { text, pieces, held: notes.flatMap((a) => heldBy(a, vp)), width: vp.width, height: vp.height };
}

function heldBy(a: Record<string, any>, vp: PageViewport): Held[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect) as number[];
  const cut = (v: number, end: number) => Math.min(end, Math.max(0, v));
  const [l, t, r, b] = [cut(Math.min(x1, x2), vp.width), cut(Math.min(y1, y2), vp.height), cut(Math.max(x1, x2), vp.width), cut(Math.max(y1, y2), vp.height)];
  // a hair smaller, so marking one field never touches the one beside it
  const edge = Math.min(r - l, b - t) * 0.12;
  const popup = a.subtype === "Popup"; // stands beside the comment it repeats
  const box = popup ? null : { x: (l + edge) / vp.width, y: (t + edge) / vp.height, w: Math.max(0.005, (r - l - 2 * edge) / vp.width), h: Math.max(0.005, (b - t - 2 * edge) / vp.height) };
  const out: Held[] = [];
  const seen = !((a.annotationFlags ?? 0) & 0x22) && !a.password; // not hidden, not shown as dots
  const add = (kind: Held["kind"], value: unknown, shown: boolean, at = box, typed = false) => {
    const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
    if (text.trim()) out.push({ kind, text, shown: shown && !popup, typed: typed && seen, box: at });
  };
  add("a form field", a.fieldValue, a.fieldType !== "Btn", box, a.fieldType === "Tx" || a.fieldType === "Ch");
  add("a form field", a.defaultFieldValue, false);
  add("the hint of a form field", a.alternativeText, false);
  add("the name of a form field", a.fieldName, false, null);
  add("a comment", a.contentsObj?.str, true, box, a.subtype === "FreeText");
  add("a comment", a.titleObj?.str, false);
  add("a link", unescaped(a.url ?? a.unsafeUrl), false);
  if (a.file) out.push({ kind: "an attached file", text: a.file.filename ?? "", shown: false, typed: false, box: null });
  return out;
}

function unescaped(url: string | undefined): string | undefined {
  try {
    return url && decodeURIComponent(url);
  } catch {
    return url; // a literal percent
  }
}

/** The same words, with every letter where the PDF's own widths put it. Slower: for boxes that take text away. */
export async function exactWords(file: File, page: number): Promise<PageWords> {
  const words = await pageWords(file, page);
  await (words.exact ??= measure(file, page, words.pieces));
  return words;
}

async function measure(file: File, page: number, pieces: Piece[]) {
  const { OPS } = await loadPdfjs();
  const pg = await (await openDoc(file)).getPage(page);
  const { fnArray, argsArray } = await pg.getOperatorList();
  const fonts = new Map<string, Map<string, number>>();
  let font = new Map<string, number>();
  const saved: (typeof font)[] = [];
  for (const [i, fn] of fnArray.entries()) {
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) saved.push(font);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) font = saved.pop() ?? font;
    else if (fn === OPS.setFont) {
      const name = argsArray[i][0] as string;
      font = fonts.get(name) ?? new Map();
      fonts.set(name, font);
    } else if (fn === OPS.showText) {
      for (const g of argsArray[i][0] as (number | null | { unicode: string; width: number })[]) {
        if (!g || typeof g === "number") continue;
        const letters = [...g.unicode.normalize("NFKC")];
        if ([...g.unicode].length === 1) font.set(g.unicode, g.width);
        // a joined “fi” comes back as two letters
        if (letters.length === 1) font.set(letters[0], g.width);
        else for (const c of letters) if (!font.has(c)) font.set(c, g.width / letters.length);
      }
    }
  }
  pg.cleanup(); // the pictures that came along
  for (const p of pieces) {
    const widths = fonts.get(p.font);
    const letters = [...p.str];
    const w = letters.map((c) => widths?.get(c) ?? (/\s/.test(c) ? 0 : NaN));
    const sum = w.reduce((a, b) => a + b, 0);
    if (!(sum > 0)) continue; // a letter the PDF never names: stay with the estimate
    // what the letters do not fill is mostly wider spaces in a justified line
    const spaces = letters.filter((c) => /\s/.test(c)).length;
    const over = p.wide - sum;
    const gap = over > 0 && over < spaces * 1000 ? over / spaces : 0;
    const total = sum + gap * spaces;
    const ends = [0];
    let x = 0;
    for (const [i, c] of letters.entries()) {
      x += w[i] + (/\s/.test(c) ? gap : 0);
      for (let k = 0; k < c.length; k++) ends.push(x / total);
    }
    p.ends = ends;
  }
}

let ruler: CanvasRenderingContext2D | null = null;

/** How far into a piece a character starts, 0..1. Without exactWords() an estimate from a similar font. */
function reach(p: Piece, chars: number): number {
  if (chars <= 0) return 0;
  if (chars >= p.str.length) return 1;
  if (p.ends) return p.ends[chars];
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = `100px ${p.family}`;
  return ruler.measureText(p.str.slice(0, chars)).width / (ruler.measureText(p.str).width || 1);
}

/** The boxes around characters start..end, one for each line. */
export function boxesFor({ pieces }: PageWords, start: number, end: number): Box[] {
  const out: Box[] = [];
  for (const p of pieces) {
    const a = Math.max(start, p.start) - p.start;
    const b = Math.min(end, p.start + p.str.length) - p.start;
    if (b <= a) continue;
    const [ra, rb] = [reach(p, a), reach(p, b)];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of [ra, rb])
      for (const u of [-0.24, 0.95]) {
        xs.push(p.o[0] + p.along[0] * r + p.up[0] * u);
        ys.push(p.o[1] + p.along[1] * r + p.up[1] * u);
      }
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: 0, h: 0 };
    box.w = Math.max(...xs) - box.x;
    box.h = Math.max(...ys) - box.y;
    const last = out.at(-1);
    if (last && Math.abs(last.y - box.y) < box.h * 0.3 && box.x - (last.x + last.w) < box.h && box.x >= last.x) {
      last.w = box.x + box.w - last.x;
      last.h = Math.max(last.h, box.h);
    } else out.push(box);
  }
  return out;
}

/** The words whose middle lies inside a box somebody drew. */
export function wordsInside(words: PageWords, box: Box): string {
  const out: string[] = [];
  for (const m of words.text.matchAll(/\S+/g)) {
    const inside = boxesFor(words, m.index, m.index + m[0].length).some((b) => {
      const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
      return cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h;
    });
    if (inside) out.push(m[0]);
  }
  return out.join(" ");
}

export interface Rule {
  regex: RegExp;
  accept?: (match: string, context: string) => boolean;
}

const IN_WORD = /[\p{Alphabetic}\p{N}]/u;

/** Plain words as a search: any case, any spacing between the words. `loose` is for taking words
 * out: six letters or digits are also found spread out, broken at a line's end or grouped otherwise. */
export function wordRule(query: string, loose = false): Rule | null {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  const plain = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!loose) return { regex: new RegExp(parts.map(plain).join("\\s+"), "giu") };
  // an accent is one sign with its letter or two
  const spelled = (signs: string[], between: string) => signs.map((c) => `(?:${[...new Set([c, c.normalize("NFD")])].map(plain).join("|")})[\\u0300-\\u036f]*`).join(between);
  const signs = [...parts.join(" ").normalize("NFC")];
  const letters = signs.filter((c) => IN_WORD.test(c));
  if (letters.length < 6) return { regex: new RegExp(parts.map((p) => spelled([...p.normalize("NFC")], "[\\u00ad\\u200b-\\u200d\\u2060\\ufeff]*")).join("\\s+"), "giu") };
  // a sign at either end, such as the + of a phone number, goes along
  const ends = [signs[0], signs.at(-1)!].map((c) => (IN_WORD.test(c) ? "" : `(?:${plain(c)})?`));
  return { regex: new RegExp(ends[0] + spelled(letters, "[^\\p{Alphabetic}\\p{N}]*") + ends[1], "giu") };
}

/** Every place in the document that a rule matches, page by page. `deep` is for taking words out:
 * exact boxes, and also what only the file holds, such as the address behind a link. */
export async function findAll(file: File, pages: number, rules: Rule[], signal?: AbortSignal, onPage?: (done: number) => void, deep = false): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let page = 1; page <= pages; page++) {
    signal?.throwIfAborted();
    const words = await pageWords(file, page);
    for (const { regex, accept } of rules) {
      for (const m of words.text.matchAll(regex)) {
        const around = words.text.slice(Math.max(0, m.index - 90), m.index + m[0].length + 90);
        if (accept && !accept(m[0].trim(), around)) continue;
        if (deep) await exactWords(file, page);
        const span: [number, number] = [m.index, m.index + m[0].length];
        const boxes = boxesFor(words, ...span);
        if (boxes.length) hits.push({ page, text: m[0].replace(/\s+/g, " ").trim(), boxes, span });
      }
      for (const { text, shown, box } of words.held) {
        if (!box || !(shown || deep)) continue;
        for (const m of text.matchAll(regex)) if (!accept || accept(m[0].trim(), text)) hits.push({ page, text: m[0].replace(/\s+/g, " ").trim(), boxes: [box] });
      }
    }
    onPage?.(page / pages);
  }
  return hits;
}

/** "page 3", "pages 2–4, 7" */
export function pagesOf(list: number[]): string {
  const runs: [number, number][] = [];
  for (const n of list) {
    const last = runs.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  const some = runs.slice(0, 6).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  return `page${list.length > 1 ? "s" : ""} ${some.join(", ")}${runs.length > 6 ? "…" : ""}`;
}

// --- taking the text out ------------------------------------------------------

// letters a font never named come back as control characters, which Word files cannot hold
const printable = (s: string) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffe\uffff]/g, ""); // eslint-disable-line no-control-regex

/** A page as plain text, in the order the file has it, with what was typed into its fields and text boxes. */
export async function plainText(file: File, page: number): Promise<string> {
  const { text, pieces, held, width, height } = await pageWords(file, page);
  const changes = pieces.filter((p) => p.again).map((p) => ({ at: text[p.start - 1] === " " ? p.start - 1 : p.start, to: p.start + p.str.length, put: "" }));
  for (const { typed, box, text: value } of held) {
    if (!typed || !box) continue;
    // after the words to its left, else at the end of the page
    let label: Piece | undefined;
    for (const p of pieces) {
      const right = p.o[0] + p.along[0];
      if (p.again || !p.str.trim() || p.o[1] < box.y || p.o[1] > box.y + box.h * 1.2 || right > box.x + box.w / 2) continue;
      if (Math.abs(p.along[1] * height) > p.along[0] * width) continue; // runs up or down the page
      if (!label || right > label.o[0] + label.along[0]) label = p;
    }
    const at = label ? label.start + label.str.length : text.length;
    changes.push({ at, to: at, put: `${label ? " " : "\n"}${value.trim().replace(/\r\n?/g, "\n")}` });
  }
  let out = "";
  let from = 0;
  for (const { at, to, put } of changes.sort((a, b) => a.at - b.at)) {
    out += text.slice(from, Math.max(from, at)) + put;
    if (put && /^\S/.test(text.slice(to))) out += " ";
    from = Math.max(from, to);
  }
  return printable(out + text.slice(from)).trim();
}

/** A word and where it stands on its line, in points along the line. */
export interface Word {
  text: string;
  x0: number;
  x1: number;
  /** its baseline, counted down the page */
  y: number;
  /** letter size */
  h: number;
  /** the file has a space before it */
  space: boolean;
}

/** Words on a page, grouped into lines by height, each line left to right. A page lying on its side
 * is read the way its text runs. `exact`: the places of words inside a piece matter too. */
export async function pageLines(file: File, page: number, exact = false): Promise<Word[][]> {
  const { pieces, held, width, height } = await (exact ? exactWords : pageWords)(file, page);
  const quarter = Math.PI / 2;
  const upright = pieces.filter((p) => !p.again).map((p) => {
    const [ax, ay, ux, uy] = [p.along[0] * width, p.along[1] * height, p.up[0] * width, p.up[1] * height];
    const angle = ax || ay ? Math.atan2(ay, ax) : Math.atan2(ux, -uy);
    const turn = Math.round(angle / quarter);
    return { p, long: Math.hypot(ax, ay), h: Math.hypot(ux, uy), turn: turn & 3, slanted: Math.abs(angle - turn * quarter) > 0.2 };
  });
  const votes = [0, 0, 0, 0];
  for (const { p, turn, slanted } of upright) if (!slanted) votes[turn] += p.str.trim().length;
  const main = votes.indexOf(Math.max(...votes));
  const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][main];
  const place = (x: number, y: number) => [x * width * cos + y * height * sin, y * height * cos - x * width * sin];

  const words: Word[] = [];
  const aside: Word[][] = []; // a stamp across the page or a note up its margin belongs to no line
  for (const { p, long, h, turn, slanted } of upright) {
    const [x, y] = place(...p.o);
    if (slanted || turn !== main) {
      const text = printable(p.str).trim();
      if (text) aside.push([{ text, x0: x, x1: x + h, y, h, space: false }]);
      continue;
    }
    // letters that run right to left are not where counting from the left puts them
    for (const m of p.str.matchAll(/[\u0590-\u08ff]/.test(p.str) ? /\S.*/g : /\S+/g)) {
      const text = printable(m[0]);
      if (text) words.push({ text, x0: x + reach(p, m.index) * long, x1: x + reach(p, m.index + m[0].length) * long, y, h, space: m.index > 0 });
    }
  }
  for (const { typed, box, text } of held) {
    if (!typed || !box) continue;
    const [a, b] = [place(box.x, box.y), place(box.x + box.w, box.y + box.h)];
    const [x0, x1, top, tall] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[1] - b[1])];
    const lines = text.trim().split(/\r\n?|\n/);
    const h = Math.min(10, (tall / lines.length) * 0.8);
    const first = tall > h * 2.5 ? top + h : top + tall / 2 + h * 0.35;
    for (const [i, line] of lines.entries()) if (printable(line).trim()) words.push({ text: printable(line).trim(), x0, x1, y: first + i * h * 1.2, h, space: true });
  }

  words.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const lines: Word[][] = [];
  let y = 0;
  for (const w of words) {
    const line = lines.at(-1);
    if (line && Math.abs(w.y - y) <= Math.max(3, w.h * 0.6)) {
      line.push(w);
      y = (y + w.y) / 2;
    } else {
      lines.push([w]);
      y = w.y;
    }
  }
  return [...lines.map((l) => l.sort((a, b) => a.x0 - b.x0)), ...aside];
}

/** Is there a space between two neighbours on a line, in the file or on the page? */
export const apart = (a: Word, b: Word) => b.space || b.x0 - a.x1 > b.h * 0.15;

export const lineText = (line: Word[]) => line.map((w, i) => (i && apart(line[i - 1], w) ? " " : "") + w.text).join("");
