import { describe, expect, test } from "bun:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PATTERNS } from "@/lib/scanner";
import { scan } from "./core.ts";

function detects(type: keyof typeof PATTERNS, text: string): boolean {
  const pattern = PATTERNS[type]!;
  const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
  for (const match of text.matchAll(regex)) {
    const value = match[0].trim();
    if (pattern.validate(value, text)) return true;
  }
  return false;
}

describe("shared privacy scanner", () => {
  test("recognizes separated payment cards without misreporting Aadhaar", () => {
    const text = "Card: 4111 1111 1111 1111";
    expect(detects("CREDIT_CARD", text)).toBe(true);
    expect(detects("AADHAAR", text)).toBe(false);
  });

  test("recognizes hyphenated payment cards", () => {
    const text = "Card: 4111-1111-1111-1111";
    expect(detects("CREDIT_CARD", text)).toBe(true);
    expect(detects("AADHAAR", text)).toBe(false);
  });

  test("still recognizes a valid Aadhaar-shaped number", () => {
    expect(detects("AADHAAR", "Aadhaar: 2345 6789 0123")).toBe(true);
  });

  test("rejects a non-Luhn long number as a payment card", () => {
    expect(detects("CREDIT_CARD", "Number: 4111 1111 1111 1112")).toBe(false);
  });

  test("classifies a separated card correctly after real PDF text extraction", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([300, 200]);
    for (const [index, text] of ["4111", "1111", "1111", "1111"].entries()) {
      page.drawText(text, { x: 30 + index * 45, y: 100, size: 18, font });
    }
    const result = await scan(await doc.save());
    expect(result.findings.filter((finding) => finding.type === "CREDIT_CARD")).toHaveLength(1);
    expect(result.findings.filter((finding) => finding.type === "AADHAAR")).toHaveLength(0);
  });
});
