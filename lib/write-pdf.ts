// Lays out plain text or simple Markdown (#, -, **bold**) on A4 pages.

import { parts, penFor, writable } from "@/lib/letters";
import { loadPdfLib } from "@/lib/pdf";

/** `gap`: how many spaces stand before it */
type Word = { text: string; bold: boolean; gap: number };

/** Split a line into words, keeping the bold flag of **marked** runs. */
function tokenize(line: string): Word[] {
  const out: Word[] = [];
  let gap = 0;
  line.split(/\*\*(?=\S)(.*?\S)\*\*/).forEach((seg, i) => {
    for (const w of seg.match(/\s+|\S+/g) ?? []) {
      if (w.trim()) out.push({ text: w, bold: i % 2 === 1, gap });
      gap = w.trim() ? 0 : 1;
    }
  });
  return out;
}

/** Plain text keeps its spaces and stars as they were typed. */
const plainWords = (line: string): Word[] => [...line.matchAll(/( *)([^ ]+)/g)].map((m) => ({ text: m[2], bold: false, gap: m[1].length }));

export async function writePdf(src: string, { markdown, dark }: { markdown: boolean; dark: boolean }): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const font = await penFor(doc, StandardFonts.Helvetica, src.includes("₹"));
  const bold = await penFor(doc, StandardFonts.HelveticaBold, markdown && src.includes("₹"));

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
  const space = font.width(" ", size);
  const lh = size * 1.45;
  let x = margin + indent;
  newPageIfNeeded(lh);
  if (words.length === 0) {
    y -= lh;
    return;
  }
  for (const word of words) {
    const f = word.bold ? bold : font;
    const width = (t: string) => f.width(t, size);
    x += word.gap * space;
    // a word wider than the line, such as a long link, goes on on the next one
    for (const text of parts(word.text, maxW - indent, width)) {
      const w = width(text);
      if (x + w > margin + maxW + 0.01 && x > margin + indent) {
        y -= lh;
        x = margin + indent;
        newPageIfNeeded(lh);
      }
      f.write(page, text, { x, y: y - size, size, color: ink });
      x += w;
    }
  }
  y -= lh;
  };

  const lines = src.replace(/\r\n/g, "\n").split("\n");
  for (const [i, raw] of lines.entries()) {
  const line = writable(raw.replace(/\t/g, "    "), `Line ${i + 1}`).trimEnd();
  if (!markdown) {
    writeWords(plainWords(line), 11);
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
    font.write(page, "•", { x: margin, y: y - 11, size: 11, color: ink });
    writeWords(tokenize(b[1]), 11, 14);
    continue;
  }
  writeWords(tokenize(line.trimStart()), 11);
  }

  return doc.save();
}
