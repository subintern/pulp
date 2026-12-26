// Shared client-side plumbing. Everything here runs in the browser only —
// no file bytes ever leave the device (that's the product).

export async function loadPdfLib() {
  return await import("pdf-lib");
}

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
    pdfjsPromise.catch(() => (pdfjsPromise = null)); // the next file tries again
  }
  return pdfjsPromise;
}

/** For the command line: its pdf.js needs no browser. */
export function setPdfjs(pdfjs: Promise<unknown>) {
  pdfjsPromise = pdfjs as typeof pdfjsPromise;
}

export function download(bytes: Uint8Array | ArrayBuffer | Blob, name: string, type: string) {
  const blob =
    bytes instanceof Blob
      ? bytes
      : new Blob([bytes instanceof Uint8Array ? (bytes as unknown as BlobPart) : bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  // an iPhone asks before it saves and may read the address only after the answer
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 60_000);
}

export function formatSize(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** Yield to the event loop so long page loops don't freeze the UI. */
export function tick(ms = 0) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Render every page of an open pdfjs document to low-res data-URL thumbnails. */
export async function docThumbs(
  doc: import("pdfjs-dist").PDFDocumentProxy,
  scale = 0.35
): Promise<string[]> {
  const thumbs: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({
      canvasContext: canvas.getContext("2d")!,
      viewport: vp,
    } as Parameters<typeof page.render>[0]).promise;
    thumbs.push(canvas.toDataURL());
  }
  return thumbs;
}

/** Render every page of a PDF to low-res data-URL thumbnails. */
export async function renderThumbs(data: ArrayBuffer, scale = 0.35): Promise<string[]> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data }).promise;
  const thumbs = await docThumbs(doc, scale);
  doc.destroy();
  return thumbs;
}

export function isPdf(f: File) {
  return f.type === "application/pdf" || /\.pdf$/i.test(f.name);
}

/**
 * Parse a page-range expression like "1-3, 7, 9-12" against a page count.
 * Returns 1-based inclusive [start, end] pairs plus human-readable errors.
 * (Same semantics as the reference implementation.)
 */
export function parseRanges(
  input: string,
  pageCount: number
): { valid: [number, number][]; errors: string[] } {
  const valid: [number, number][] = [];
  const errors: string[] = [];
  if (!input.trim()) return { valid, errors };
  for (const raw of input.split(",")) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) {
      errors.push(`"${part}" isn't a page or range`);
      continue;
    }
    const start = parseInt(m[1], 10);
    const end = m[2] ? parseInt(m[2], 10) : start;
    if (start < 1 || end > pageCount) {
      errors.push(`"${part}" is outside 1–${pageCount}`);
    } else if (start > end) {
      errors.push(`"${part}" is reversed`);
    } else {
      valid.push([start, end]);
    }
  }
  return { valid, errors };
}
