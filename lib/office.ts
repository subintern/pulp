// Lazy-loaded office-conversion libraries (from CDN, only when a converter
// tool actually runs) + a shared "rasterize a DOM element into a PDF" helper.
//
// As with OCR: only the *library code* comes from the CDN. Your file bytes are
// read and converted entirely on-device — nothing is uploaded. These tools do
// need a network connection the first time (to fetch the library); the rest of
// pulp works fully offline.

import { loadScript } from "@/lib/cdn";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const loadMammoth = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/mammoth@1.7.2/mammoth.browser.min.js", "mammoth");
export const loadHtml2canvas = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", "html2canvas");
export const loadJsPdf = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js", "jspdf");
export const loadXLSX = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", "XLSX");
export const loadDocx = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js", "docx");

/**
 * Render an offscreen DOM element (already laid out at A4 width) into a
 * multi-page A4 PDF via html2canvas + jsPDF. Returns the PDF bytes.
 */
export async function elementToPdf(el: HTMLElement): Promise<Uint8Array> {
  const html2canvas = await loadHtml2canvas();
  const jspdf = await loadJsPdf();
  const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
  const img = canvas.toDataURL("image/jpeg", 0.92);
  const pdf = new jspdf.jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  const pageW = 595.28;
  const pageH = 841.89;
  const imgW = pageW;
  const imgH = (canvas.height * imgW) / canvas.width;
  let heightLeft = imgH;
  let pos = 0;
  pdf.addImage(img, "JPEG", 0, pos, imgW, imgH);
  heightLeft -= pageH;
  while (heightLeft > 0) {
    pos = heightLeft - imgH;
    pdf.addPage();
    pdf.addImage(img, "JPEG", 0, pos, imgW, imgH);
    heightLeft -= pageH;
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}
