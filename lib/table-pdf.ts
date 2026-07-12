// Render a 2-D array of cells to a landscape A4 table PDF with a repeating
// header row. Shared by the CSV→PDF and Excel→PDF tools.

import { loadPdfLib } from "@/lib/pdf";

export async function rowsToPdf(rows: string[][]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const [W, H] = [841.89, 595.28]; // A4 landscape
  const margin = 36;
  const size = 9;
  const rowH = 18;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const colW = (W - margin * 2) / cols;
  const ink = rgb(0.12, 0.12, 0.12);
  const line = rgb(0.8, 0.8, 0.8);

  let page = doc.addPage([W, H]);
  let y = H - margin;

  const clip = (t: string, f: typeof font) => {
    const max = colW - 8;
    if (f.widthOfTextAtSize(t, size) <= max) return t;
    let s = t;
    while (s.length > 1 && f.widthOfTextAtSize(s + "…", size) > max) s = s.slice(0, -1);
    return s + "…";
  };

  const drawRow = (cells: string[], header: boolean) => {
    const f = header ? bold : font;
    for (let c = 0; c < cols; c++) {
      const x = margin + c * colW;
      page.drawText(clip(String(cells[c] ?? ""), f), { x: x + 4, y: y - size - 4, size, font: f, color: ink });
    }
    page.drawLine({ start: { x: margin, y: y - rowH }, end: { x: W - margin, y: y - rowH }, thickness: 0.5, color: line });
    y -= rowH;
  };

  const header = rows[0] ?? [];
  drawRow(header, true);
  for (let i = 1; i < rows.length; i++) {
    if (y - rowH < margin) {
      page = doc.addPage([W, H]);
      y = H - margin;
      drawRow(header, true); // repeat header per page
    }
    drawRow(rows[i], false);
  }
  return doc.save();
}
