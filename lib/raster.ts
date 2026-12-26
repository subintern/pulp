// Whole pages as pictures, for the tools that need pixels. pdf.js draws in short
// slices, so the page stays responsive; the signal is checked between pages.

import type { JobContext } from "@/lib/engine";
import { encodeCanvas, openDoc, rasterPage } from "@/lib/doc";

export interface PagePicture {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

/** Draw the pages one after the other and keep what `make` returns for each. Size in points. */
export async function onPages<T>(
  file: File,
  ctx: JobContext,
  { scale: scaleOf, label }: { scale: number | ((page: number) => number); label: string },
  make: (canvas: HTMLCanvasElement, page: number, size: { width: number; height: number }) => Promise<T>
): Promise<T[]> {
  const doc = await openDoc(file);
  const out: T[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`${label}, page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    const scale = typeof scaleOf === "number" ? scaleOf : scaleOf(n);
    const canvas = await rasterPage(doc, n, { scale });
    try {
      (await doc.getPage(n)).cleanup(); // the photos of a long scan would add up
      out.push(await make(canvas, n, { width: canvas.width / scale, height: canvas.height / scale }));
    } finally {
      canvas.width = canvas.height = 0; // Safari is slow to free the pixels of a canvas nobody holds
    }
  }
  ctx.signal.throwIfAborted();
  return out;
}

/** Draw the pages, let `paint` change each canvas, and return JPEGs. */
export const pagePictures = (file: File, ctx: JobContext, { quality, paint, ...how }: { scale: number; quality: number; label: string; paint?: (canvas: HTMLCanvasElement, page: number) => void }): Promise<PagePicture[]> =>
  onPages(file, ctx, how, async (canvas, page, size) => {
    paint?.(canvas, page);
    return { ...size, jpeg: await encodeCanvas(canvas, "image/jpeg", quality) };
  });
