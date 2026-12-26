// The letters of pulp's built-in fonts: Windows-1252, which covers Western European text.
// ₹ comes from a small font of pulp's own.

import type { PDFDocument, PDFFont, PDFPage, PDFPageDrawTextOptions, StandardFonts } from "pdf-lib";
import { loadPdfLib } from "@/lib/pdf";
import { Say } from "@/lib/say";

/** For use between [ and ] of a regular expression. */
export const LETTERS = "\\x20-\\x7e\\xa0-\\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const OTHER = new RegExp(`[^${LETTERS}₹]`, "u");

/** The line as pulp's fonts can write it. `where` names the line when a letter is missing. */
export function writable(line: string, where: string): string {
  const text = line
    .normalize("NFC")
    .replace(/[\t\u2000-\u200a\u202f]/g, " ")
    .replace(/[\u2010\u2011\u2212]/g, "-")
    .replace(/[\0-\x1f\x7f-\x9f\xad\u200b\u200e\u200f\u2060\ufeff]/g, ""); // eslint-disable-line no-control-regex
  const letter = OTHER.exec(text)?.[0];
  if (letter) throw new Say(`${where} has “${letter}”. pulp’s built-in font covers Western European letters only, so it can’t print that. Take it out and try again.`);
  return text;
}

/** ₹ is as wide as a digit of Helvetica: this much of the size. */
const RUPEE = 0.556;

/** The small font with ₹ in it, put into `doc`. */
async function rupeeFont(doc: PDFDocument, bold: boolean): Promise<PDFFont> {
  const { PDFHexString, PDFString, StandardFonts } = await loadPdfLib();
  const { BOLD, REGULAR } = await import("@/lib/rupee");
  const { context } = doc;
  const name = bold ? "PulpRupee-Bold" : "PulpRupee-Regular";
  const data = Uint8Array.from(atob(bold ? BOLD : REGULAR), (c) => c.charCodeAt(0));
  const descriptor = context.obj({
    Type: "FontDescriptor",
    FontName: name,
    Flags: 4,
    FontBBox: [0, 0, 556, 712],
    ItalicAngle: 0,
    Ascent: 905,
    Descent: -212,
    CapHeight: 712,
    StemV: bold ? 140 : 80,
    FontFile2: context.register(context.flateStream(data, { Length1: data.length })),
  });
  const glyphs = context.obj({
    Type: "Font",
    Subtype: "CIDFontType2",
    BaseFont: name,
    CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 },
    FontDescriptor: context.register(descriptor),
    DW: RUPEE * 1000,
    CIDToGIDMap: "Identity",
  });
  // what readers copy and find for the one sign
  const words = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfchar
<0001> <20B9>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  // pdf-lib takes other fonts only with a library for reading them, so this one goes in by hand
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  context.assign(
    font.ref,
    context.obj({ Type: "Font", Subtype: "Type0", BaseFont: name, Encoding: "Identity-H", DescendantFonts: [context.register(glyphs)], ToUnicode: context.register(context.flateStream(words)) })
  );
  return Object.assign(font, { name, encodeText: (text: string) => PDFHexString.of("0001".repeat(text.length)), embed: async () => {} });
}

export interface Pen {
  width: (text: string, size: number) => number;
  write: (page: PDFPage, text: string, at: PDFPageDrawTextOptions & { x: number; y: number; size: number }) => void;
}

/** Writes with a built-in font, and with the small one where the text has ₹. `rupee`: some of the text has. */
export async function penFor(doc: PDFDocument, face: StandardFonts, rupee: boolean): Promise<Pen> {
  const font = await doc.embedFont(face);
  if (!rupee) return { width: (text, size) => font.widthOfTextAtSize(text, size), write: (page, text, at) => page.drawText(text, { ...at, font }) };
  const sign = await rupeeFont(doc, face.endsWith("Bold"));
  const pieces = (text: string) => text.split(/(₹+)/).filter(Boolean);
  const width = (piece: string, size: number) => (piece[0] === "₹" ? piece.length * RUPEE * size : font.widthOfTextAtSize(piece, size));
  return {
    width: (text, size) => pieces(text).reduce((w, piece) => w + width(piece, size), 0),
    write: (page, text, at) => {
      const angle = ((at.rotate?.angle ?? 0) * Math.PI) / 180;
      let { x, y } = at;
      for (const piece of pieces(text)) {
        page.drawText(piece, { ...at, x, y, font: piece[0] === "₹" ? sign : font });
        // letter by letter: pdf-lib counts pairs such as To closer together than it writes them
        for (const c of piece) {
          x += Math.cos(angle) * width(c, at.size);
          y += Math.sin(angle) * width(c, at.size);
        }
      }
    },
  };
}

/** Cut a word that is wider than a line into parts that fit. */
export function parts(word: string, max: number, width: (text: string) => number): string[] {
  if (width(word) <= max) return [word];
  const out: string[] = [];
  let part = "";
  let w = 0;
  for (const c of word) {
    const cw = width(c);
    if (part && w + cw > max) {
      out.push(part);
      part = "";
      w = 0;
    }
    part += c;
    w += cw;
  }
  out.push(part);
  return out;
}
