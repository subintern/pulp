// Lazy-loaded office-conversion libraries (from CDN, only when a converter
// tool actually runs) + a shared "rasterize a DOM element into a PDF" helper.
//
// As with OCR: only the *library code* comes from the CDN. Your file bytes are
// read and converted entirely on-device — nothing is uploaded. These tools do
// need a network connection the first time (to fetch the library); the rest of
// pulp works fully offline.

import { loadScript } from "@/lib/cdn";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const loadHtml2canvas = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", "html2canvas", "sha256-6H5VB5QyLldKH9oMFUmjxw2uWpPZETQXpCkBaDjquMs=");
export const loadJsPdf = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js", "jspdf", "sha256-hbosw/+FiiD6Sf5uRXvshj6kC1Wp83JeWKlA5i9vYaQ=");
export const loadXLSX = () =>
  loadScript<any>(
    "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
    "XLSX",
    "sha256-zAFRMKqFIefwiPiImOupSczcv7ON8L0Sm0S3Jzw6b0E="
  );
export const loadDocx = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js", "docx", "sha256-AtVo0gPAGArzdgm89f9sCRnSIPkzqIyoluugVWoI+q0=");

// Both libraries publish window.docx. loadScript keeps each result by URL.
export async function loadDocxPreview() {
  await loadScript("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", "JSZip", "sha256-rMfkFFWoB2W1/Zx+4bgHim0WC7vKRVrq6FTeZclH1Z4=");
  return loadScript<any>("https://cdn.jsdelivr.net/npm/docx-preview@0.3.5/dist/docx-preview.min.js", "docx", "sha256-zwIBvGFRUu/Tlcph+IeApdGtEu3apYPUWrDE5AW5j9w=");
}

interface TextRun {
  text: string;
  x: number; // px, relative to the page element
  y: number;
  w: number;
  h: number;
}

/**
 * Collect the visible text of a page element as positioned line fragments,
 * using the live DOM layout (Range.getClientRects), so an invisible PDF text
 * layer can be placed exactly where the rasterized pixels are.
 */
function collectTextRuns(pageEl: HTMLElement): TextRun[] {
  const pageRect = pageEl.getBoundingClientRect();
  const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const runs: TextRun[] = [];
  const oneLine = (node: Text, start: number, end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    return range.getClientRects().length <= 1;
  };
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const text = node.textContent ?? "";
    if (!text.trim()) continue;
    let start = 0;
    while (start < text.length) {
      // binary-search the longest prefix from `start` that stays on one line
      let lo = start + 1;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (oneLine(node, start, mid)) lo = mid;
        else hi = mid - 1;
      }
      range.setStart(node, start);
      range.setEnd(node, lo);
      const r = range.getBoundingClientRect();
      const line = text.slice(start, lo);
      if (line.trim() && r.width > 0 && r.height > 0) {
        runs.push({ text: line, x: r.left - pageRect.left, y: r.top - pageRect.top, w: r.width, h: r.height });
      }
      start = lo;
    }
  }
  return runs;
}

/**
 * Rasterize a list of already-paginated page elements (e.g. docx-preview's
 * per-page <section>s) into a PDF, one PDF page per element, each sized to
 * the element's real dimensions (CSS px → pt at 0.75). Each page also gets
 * an invisible text layer (PDF text rendering mode 3) built from the same
 * DOM layout, so the output is selectable, searchable, and copyable.
 */
export async function pagesToPdf(pages: HTMLElement[], onPage?: (done: number, total: number) => void): Promise<Uint8Array> {
  if (!pages.length) throw new Error("nothing to render");
  const html2canvas = await loadHtml2canvas();
  const jspdf = await loadJsPdf();
  const PX_TO_PT = 0.75;
  let pdf: any = null;
  for (const [i, el] of pages.entries()) {
    onPage?.(i, pages.length);
    const wPt = el.offsetWidth * PX_TO_PT;
    const hPt = el.offsetHeight * PX_TO_PT;
    const orientation = wPt > hPt ? "landscape" : "portrait";
    if (!pdf) pdf = new jspdf.jsPDF({ unit: "pt", format: [wPt, hPt], orientation });
    else pdf.addPage([wPt, hPt], orientation);
    const runs = collectTextRuns(el);
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, wPt, hPt);
    for (const run of runs) {
      // font size from the line-box height; baseline ≈ 80% down the box
      const size = Math.max(4, run.h * PX_TO_PT * 0.85);
      pdf.setFontSize(size);
      // stretch glyphs to span the measured width so selection tracks the pixels
      const natural = pdf.getTextWidth(run.text);
      const targetW = run.w * PX_TO_PT;
      const horizontalScale = natural > 0 ? targetW / natural : 1;
      pdf.text(run.text, run.x * PX_TO_PT, (run.y + run.h * 0.8) * PX_TO_PT, {
        renderingMode: "invisible",
        horizontalScale,
      });
    }
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}
