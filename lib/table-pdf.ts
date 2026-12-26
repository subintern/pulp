// Render a 2-D array of cells to a landscape A4 table PDF with a repeating
// header row. Shared by the CSV→PDF and Excel→PDF tools.

import { parts, penFor, writable } from "@/lib/letters";
import { loadPdfLib } from "@/lib/pdf";

export async function rowsToPdf(rows: string[][]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const cells = rows.map((r, i) => r.map((c) => String(c ?? "").split(/\r\n?|\n/).map((l) => writable(l, `Row ${i + 1} of the table`))));
  const rupee = (part: string[][][]) => part.some((r) => r.some((c) => c.some((l) => l.includes("₹"))));
  const font = await penFor(doc, StandardFonts.Helvetica, rupee(cells.slice(1)));
  const bold = await penFor(doc, StandardFonts.HelveticaBold, rupee(cells.slice(0, 1)));

  const [W, H] = [841.89, 595.28]; // A4 landscape
  const margin = 36;
  const room = W - margin * 2;
  const ink = rgb(0.12, 0.12, 0.12);
  const line = rgb(0.8, 0.8, 0.8);
  const width = (t: string, header: boolean) => (header ? bold : font).width(t, 1);

  const cols = cells.reduce((n, r) => Math.max(n, r.length), 1);
  // text alone in its row, such as a title, runs on over the empty cells beside it
  const alone = cells.map((r) => r.filter((c) => c.some((l) => l.trim())).length === 1 && cols > 1);

  // widths at 1 pt: what a column needs to keep its words whole, and what to keep its lines whole
  const need = new Array<number>(cols).fill(1);
  const want = new Array<number>(cols).fill(1);
  cells.forEach((r, i) => {
    r.forEach((c, j) => {
      for (const l of c) {
        if (!alone[i]) want[j] = Math.max(want[j], width(l, i === 0));
        for (const word of l.split(" ")) need[j] = Math.max(need[j], Math.min(14, width(word, i === 0)));
      }
    });
  });
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const pad = Math.min(4, (room / cols) * 0.1);
  const inner = room - cols * pad * 2;
  // many columns: smaller letters before a number is broken in two
  const size = Math.max(5, Math.min(9, inner / sum(need)));
  const spare = Math.max(0, inner / size - sum(need));
  const share = Math.min(1, spare / (sum(want.map((w, j) => Math.max(0, w - need[j]))) || 1));
  const wide = need.map((n, j) => n + Math.max(0, want[j] - n) * share);
  const colW = wide.map((w) => (w * inner) / sum(wide) + pad * 2);
  let edge = margin;
  const colX = colW.map((w) => (edge += w) - w);

  const wrap = (text: string, header: boolean, max: number) => {
    const measure = (t: string) => width(t, header) * size;
    if (measure(text) <= max) return [text];
    const out: string[] = [];
    let now = "";
    for (const word of text.split(/ +/).flatMap((w) => parts(w, max, measure))) {
      if (now && measure(`${now} ${word}`) > max) {
        out.push(now);
        now = word;
      } else now = now ? `${now} ${word}` : word;
    }
    return [...out, now];
  };

  const lead = size * 1.25;
  const gap = 7;
  let page = doc.addPage([W, H]);
  let y = H - margin;

  const layout = (i: number) => cells[i].map((c, j) => c.flatMap((l) => wrap(l, i === 0, (alone[i] ? margin + room - colX[j] : colW[j]) - pad * 2 + 0.01)));
  const linesOf = (row: string[][]) => row.reduce((n, c) => Math.max(n, c.length), 1);
  const drawRow = (row: string[][], header: boolean, next: () => void) => {
    const all = linesOf(row);
    for (let at = 0; at < all; ) {
      const n = Math.min(all - at, Math.floor((y - margin - gap) / lead));
      row.forEach((c, j) => {
        c.slice(at, at + n).forEach((text, k) => {
          if (text.trim()) (header ? bold : font).write(page, text, { x: colX[j] + pad, y: y - size - 4 - k * lead, size, color: ink });
        });
      });
      y -= n * lead + gap;
      page.drawLine({ start: { x: margin, y }, end: { x: W - margin, y }, thickness: 0.5, color: line });
      at += n;
      if (at < all) next(); // a row taller than the page goes on on the next one
    }
  };

  const header = layout(0);
  const headH = linesOf(header) * lead + gap;
  const nextPage = () => {
    page = doc.addPage([W, H]);
    y = H - margin;
    if (headH < (H - margin * 2) / 2) drawRow(header, true, () => {}); // repeat header per page
  };
  drawRow(header, true, () => {
    page = doc.addPage([W, H]);
    y = H - margin;
  });
  for (let i = 1; i < rows.length; i++) {
    const row = layout(i);
    if (y - linesOf(row) * lead - gap < margin && (y < H - margin - headH - 1 || y - lead - gap < margin)) nextPage();
    drawRow(row, false, nextPage);
  }
  return doc.save();
}
