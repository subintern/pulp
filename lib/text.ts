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
}

/** Text a page carries in a comment, form field or link. */
export interface Held {
  /** reads after "in" */
  kind: "a comment" | "a form field" | "the hint of a form field" | "the name of a form field" | "a link" | "an attached file";
  text: string;
  /** a visitor sees it on the page or in the comment */
  shown: boolean;
  /** null: nothing on the page to mark */
  box: Box | null;
}

export interface PageWords {
  text: string;
  pieces: Piece[];
  held: Held[];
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
  let end: { x: number; y: number } | null = null;
  for (const it of items) {
    if (!("str" in it)) continue;
    const t = it.transform as number[];
    const size = Math.hypot(t[0], t[1]) || 1;
    if (it.str) {
      // PDFs often leave the space between two pieces out: put it back
      const gap = end && Math.abs(end.y - t[5]) < size * 0.5 ? t[4] - end.x : 0;
      if (gap > size * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += " ";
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
      });
      text += it.str;
      end = { x: t[4] + it.width, y: t[5] };
    }
    if (it.hasEOL) text += "\n";
  }
  return { text, pieces, held: notes.flatMap((a) => heldBy(a, vp)) };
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
  const add = (kind: Held["kind"], value: unknown, shown: boolean, at = box) => {
    const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
    if (text.trim()) out.push({ kind, text, shown: shown && !popup, box: at });
  };
  add("a form field", a.fieldValue, a.fieldType !== "Btn");
  add("a form field", a.defaultFieldValue, false);
  add("the hint of a form field", a.alternativeText, false);
  add("the name of a form field", a.fieldName, false, null);
  add("a comment", a.contentsObj?.str, true);
  add("a comment", a.titleObj?.str, false);
  add("a link", unescaped(a.url ?? a.unsafeUrl), false);
  if (a.file) out.push({ kind: "an attached file", text: a.file.filename ?? "", shown: false, box: null });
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
