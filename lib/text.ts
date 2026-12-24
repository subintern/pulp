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
  family: string;
  /** baseline start, direction and up vector, in fractions of the page */
  o: [number, number];
  along: [number, number];
  up: [number, number];
}

export interface PageWords {
  text: string;
  pieces: Piece[];
}

export interface Hit {
  page: number; // from 1
  text: string;
  boxes: Box[];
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
  const { items, styles } = await pg.getTextContent();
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
  return { text, pieces };
}

let ruler: CanvasRenderingContext2D | null = null;

/** How far into a piece a character starts, 0..1. PDFs give only the whole width. */
function reach(p: Piece, chars: number): number {
  if (chars <= 0) return 0;
  if (chars >= p.str.length) return 1;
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

/** Plain words as a search: any case, any spacing between the words. */
export function wordRule(query: string): Rule | null {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  return { regex: new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "giu") };
}

/** Every place in the document that a rule matches, page by page. */
export async function findAll(file: File, pages: number, rules: Rule[], signal?: AbortSignal, onPage?: (done: number) => void): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let page = 1; page <= pages; page++) {
    signal?.throwIfAborted();
    const words = await pageWords(file, page);
    for (const { regex, accept } of rules) {
      for (const m of words.text.matchAll(regex)) {
        const around = words.text.slice(Math.max(0, m.index - 90), m.index + m[0].length + 90);
        if (accept && !accept(m[0].trim(), around)) continue;
        const boxes = boxesFor(words, m.index, m.index + m[0].length);
        if (boxes.length) hits.push({ page, text: m[0].replace(/\s+/g, " ").trim(), boxes });
      }
    }
    onPage?.(page / pages);
  }
  return hits;
}
