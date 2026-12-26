// What "Black out parts" has marked on a file, and the black that covers it. The page
// shows and burns the same boxes.

import { baseName, fileId } from "@/lib/files";
import type { Saved } from "@/lib/picture-pdf";
import type { Box } from "@/lib/text";

export interface Mark {
  id: number;
  page: number; // from 1
  boxes: Box[];
  /** the words underneath; empty for a drawn box until it is looked up */
  text: string;
  /** which search it came from; drawn boxes have none */
  from?: string;
  on: boolean;
}

export const marksKey = (file: File) => `redact.${fileId(file)}`;
/** What the visitor was told to look at there, beside the marks. */
export const notesKey = (file: File) => `redact.notes.${fileId(file)}`;

/** Does this file have marks that are not black in it yet? They belong to the file, not to the
 * open tool: until they are burnt in or taken off, it is not saved and no other tool gets it. */
export function waitsForBlack(kept: ReadonlyMap<string, unknown>, file: File): boolean {
  return !!(kept.get(marksKey(file)) as Mark[] | undefined)?.some((m) => m.on);
}

/** What a blacked out file is called when nothing of its own name can stay. */
export const NAMELESS = "blacked-out.pdf";

/** The name of a file without the parts that hold a word that is black in it. */
export function nameWithout(name: string, black: string[]): string {
  const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = black.flatMap((text) => {
    const parts = plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];
    return [...parts, parts.join("")]; // together too: M E H T A
  });
  const base = baseName(name);
  const left = base.replace(/[\p{L}\p{M}\p{N}]+/gu, (part) => {
    const p = plain(part);
    return words.some((w) => w === p || (w.length > 2 && p.includes(w)) || (/^\d{3,}$/.test(p) && w.includes(p))) ? "" : part;
  });
  if (left === base) return name;
  const tidy = left.replace(/[^\p{L}\p{M}\p{N}]{2,}/gu, (signs) => signs[0]).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "");
  return /[\p{L}\p{N}]{2}/u.test(tidy) ? `${tidy}.pdf` : NAMELESS;
}

export interface Black extends Box {
  /** the marks it covers */
  of: number[];
}

/** A box along its line, in points. */
interface Strip {
  from: number;
  to: number;
  /** how far it can grow before it meets another word */
  least: number;
  most: number;
  top: number;
  end: number;
  /** height of the letters */
  letters: number;
  tall: boolean;
  of: number[];
}

/** Margin and step grow with the letters up to this height: a form field can be half a page high. */
const LINE = 40;

/** Marks as they get black on a page of `w` by `h` points. A drawn box stays as it was drawn. Found
 * words get a margin, because letters reach past their measured place, one box where two touch on a
 * line, and a length in steps of three times their height, so that it does not fit one name. The
 * painted area of a pattern stays as it is too. */
export function blackBoxes(marks: Pick<Mark, "id" | "boxes" | "from">[], [w, h]: [number, number]): Black[] {
  const drawn = marks.flatMap((m) => (m.boxes.flatMap((b) => (m.from && !b.area ? [] : { x: b.x, y: b.y, w: b.w, h: b.h, of: [m.id] }))));
  let strips = marks.flatMap((m) =>
    m.from
      ? m.boxes.filter((b) => !b.area).map((b): Strip => {
          const tall = !!b.tall;
          const [from, long, top, high] = tall ? [b.y * h, b.h * h, b.x * w, b.w * w] : [b.x * w, b.w * w, b.y * h, b.h * h];
          const across = high * 0.16;
          const letters = Math.min(high, LINE);
          const along = Math.max(across, letters * 0.2);
          const [before, behind] = (b.room ?? [1, 1]).map((r) => r * (tall ? h : w) - letters * 0.1);
          return { from: from - along, to: from + long + along, least: from - before, most: from + long + behind, top: top - across, end: top + high + across, letters: high, tall, of: [m.id] };
        })
      : []
  );
  for (let before = Infinity; strips.length < before; ) {
    before = strips.length;
    strips = joined(strips.map((s) => stepped(s, s.tall ? h : w)));
  }
  const found = strips.map(({ from, to, top, end, tall, of }) => {
    const [x0, x1, y0, y1] = tall ? [top, end, from, to] : [from, to, top, end];
    const [x, y] = [Math.max(0, x0 / w), Math.max(0, y0 / h)];
    return { x, y, w: Math.min(1, x1 / w) - x, h: Math.min(1, y1 / h) - y, of };
  });
  return [...drawn, ...found].filter((b) => b.w > 0 && b.h > 0);
}

/** Longer up to the next step: over the free space behind it, then before it, and over another word only
 * when that is not enough. */
function stepped(s: Strip, line: number): Strip {
  let [from, to] = [Math.max(0, s.from), Math.min(line, s.to)];
  const step = 3 * Math.max(1, Math.min(s.letters, LINE));
  let more = Math.min(line, Math.ceil((to - from) / step - 1e-6) * step) - (to - from);
  const grow = (space: number) => {
    const by = Math.max(0, Math.min(more, space));
    more -= by;
    return by;
  };
  to += grow(s.most - to);
  from -= grow(from - s.least);
  to += grow(line - to);
  from -= more;
  return { ...s, from, to };
}

function joined(strips: Strip[]): Strip[] {
  const out: Strip[] = [];
  for (const s of strips.toSorted((a, b) => a.from - b.from)) {
    const same = out.find((o) => o.tall === s.tall && s.from <= o.to && Math.min(o.end, s.end) - Math.max(o.top, s.top) > Math.min(o.end - o.top, s.end - s.top) / 2);
    if (!same) out.push({ ...s });
    else Object.assign(same, { to: Math.max(same.to, s.to), least: Math.min(same.least, s.least), most: Math.max(same.most, s.most), top: Math.min(same.top, s.top), end: Math.max(same.end, s.end), letters: Math.max(same.letters, s.letters), of: [...new Set([...same.of, ...s.of])] });
  }
  return out;
}

/** The pixels of a box in a picture, never fewer than it covers. */
export function pixelsOf(b: Box, width: number, height: number): [x: number, y: number, w: number, h: number] {
  const [x, y] = [Math.max(0, Math.floor(b.x * width)), Math.max(0, Math.floor(b.y * height))];
  return [x, y, Math.min(width, Math.ceil((b.x + b.w) * width)) - x, Math.min(height, Math.ceil((b.y + b.h) * height)) - y];
}

/** Are these pixels black, but for the faint shimmer a JPEG leaves along an edge? */
function isBlack(rgba: Uint8ClampedArray): boolean {
  // a picture that was never drawn is clear, not black
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] < 255 || rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114 > 80) return false;
  return rgba.length > 0;
}

/** The same for a lossless picture, `depth` bytes to a pixel. A browser may shift single pixels by one against tracking. */
function isBlackIn(rows: Uint8Array, width: number, depth: number, [x, y, w, h]: ReturnType<typeof pixelsOf>): boolean {
  for (let row = y; row < y + h; row++) for (let i = (row * width + x) * depth; i < (row * width + x + w) * depth; i++) if (rows[i] > 8) return false;
  return w > 0 && h > 0;
}

/** Is every box black in the picture of a page as it stands in the saved file? `drawn` opens a JPEG. */
export async function allBlack(saved: Saved, boxes: Box[], drawn: (jpeg: Uint8Array) => Promise<{ getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } }>): Promise<boolean> {
  if (!boxes.length) return true;
  const spots = boxes.map((b) => pixelsOf(b, saved.width, saved.height));
  if ("rows" in saved) return spots.every((spot) => isBlackIn(saved.rows, saved.width, saved.depth, spot));
  const g = await drawn(saved.jpeg);
  return spots.every((spot) => isBlack(g.getImageData(...spot).data));
}
