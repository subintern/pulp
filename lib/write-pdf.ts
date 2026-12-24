// Lays out plain text or simple Markdown (#, -, **bold**) on A4 pages.

import { loadPdfLib } from "@/lib/pdf";

type Word = { text: string; bold: boolean };

/** Split a line into words, keeping the bold flag of **marked** runs. */
function tokenize(line: string): Word[] {
  const out: Word[] = [];
  let bold = false;
  for (const seg of line.split("**")) {
    for (const w of seg.split(/\s+/)) {
      if (w) out.push({ text: w, bold });
    }
    bold = !bold;
  }
  return out;
}

export async function writePdf(src: string, { markdown, dark }: { markdown: boolean; dark: boolean }): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const [W, H] = [595.28, 841.89];
  const margin = 56;
  const maxW = W - margin * 2;
  const ink = dark ? rgb(0.88, 0.88, 0.86) : rgb(0.1, 0.1, 0.1);
  const paper = dark ? rgb(0.07, 0.07, 0.07) : null;

  // a transparent page renders white in every viewer, so light mode needs no
  // fill — dark mode must paint the sheet itself.
  const addPage = () => {
  const p = doc.addPage([W, H]);
  if (paper) p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: paper });
  return p;
  };

  let page = addPage();
  let y = H - margin;

  const newPageIfNeeded = (lh: number) => {
  if (y - lh < margin) {
    page = addPage();
    y = H - margin;
  }
  };

  // lay out a list of (bold-flagged) words with wrapping at a given size/indent
  const writeWords = (words: Word[], size: number, indent = 0) => {
  const space = font.widthOfTextAtSize(" ", size);
  const lh = size * 1.45;
  let x = margin + indent;
  newPageIfNeeded(lh);
  if (words.length === 0) {
    y -= lh;
    return;
  }
  for (const word of words) {
    const f = word.bold ? bold : font;
    const w = f.widthOfTextAtSize(word.text, size);
    if (x + w > margin + maxW && x > margin + indent) {
      y -= lh;
      x = margin + indent;
      newPageIfNeeded(lh);
    }
    page.drawText(word.text, { x, y: y - size, size, font: f, color: ink });
    x += w + space;
  }
  y -= lh;
  };

  const lines = src.replace(/\r\n/g, "\n").split("\n");
  for (const raw of lines) {
  const line = raw.replace(/\s+$/, "");
  if (!markdown) {
    writeWords(line.split(/\s+/).filter(Boolean).map((t) => ({ text: t, bold: false })), 11);
    continue;
  }
  if (!line.trim()) {
    y -= 8; // paragraph gap
    continue;
  }
  const h = /^(#{1,3})\s+(.*)$/.exec(line);
  if (h) {
    const size = h[1].length === 1 ? 22 : h[1].length === 2 ? 16 : 13;
    y -= 6;
    writeWords(tokenize(h[2]).map((w) => ({ ...w, bold: true })), size);
    continue;
  }
  const b = /^[-*]\s+(.*)$/.exec(line);
  if (b) {
    newPageIfNeeded(16);
    page.drawText("•", { x: margin, y: y - 11, size: 11, font, color: ink });
    writeWords(tokenize(b[1]), 11, 14);
    continue;
  }
  writeWords(tokenize(line), 11);
  }

  return doc.save();
}
