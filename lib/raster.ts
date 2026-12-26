// Whole pages as pictures, for the tools that need pixels. pdf.js draws in short
// slices, so the page stays responsive; the signal is checked between pages.

import type { JobContext } from "@/lib/engine";
import { encodeCanvas, openDoc, rasterPage } from "@/lib/doc";

export interface PagePicture {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

/** Draw pages (from 1), let `paint` change each canvas, and return JPEGs. */
export async function pagePictures(
  file: File,
  ctx: JobContext,
  { scale: scaleOf, quality, pages, label, paint }: { scale: number | ((page: number) => number); quality: number; pages?: number[]; label: string; paint?: (canvas: HTMLCanvasElement, page: number) => void }
): Promise<PagePicture[]> {
  const doc = await openDoc(file);
  const list = pages ?? Array.from({ length: doc.numPages }, (_, i) => i + 1);
  const out: PagePicture[] = [];
  for (const [i, n] of list.entries()) {
    ctx.signal.throwIfAborted();
    ctx.progress(`${label}, page ${i + 1} of ${list.length}`, i / list.length);
    const scale = typeof scaleOf === "number" ? scaleOf : scaleOf(n);
    const canvas = await rasterPage(doc, n, { scale });
    (await doc.getPage(n)).cleanup(); // the photos of a long scan would add up
    paint?.(canvas, n);
    out.push({ width: canvas.width / scale, height: canvas.height / scale, jpeg: await encodeCanvas(canvas, "image/jpeg", quality) });
    canvas.width = canvas.height = 0; // Safari is slow to free the pixels of a canvas nobody holds
  }
  ctx.signal.throwIfAborted();
  return out;
}
