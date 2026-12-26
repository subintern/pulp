import { describe, expect, test } from "bun:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { check, heldTexts, PATTERNS } from "@/lib/scanner";
import { scan } from "./core.ts";

function detects(type: keyof typeof PATTERNS, text: string): boolean {
  const pattern = PATTERNS[type]!;
  for (const match of text.matchAll(pattern.regex)) {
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

  test.each([
    ["CREDIT_CARD", "Card 4111 1111 1111 1111 12/28 CVV"],
    ["CREDIT_CARD", "1 4111 1111 1111 1111 Visa"],
    ["CREDIT_CARD", "2028 4111 1111 1111 1111 123"],
    ["CREDIT_CARD", "2223 0000 0000 0007"],
    ["CREDIT_CARD", "5085 0000 0000 0007"],
    ["CREDIT_CARD", "8174 0000 0000 0003"],
    ["AADHAAR", "1 2345 6789 0124 Ramesh"],
    ["AADHAAR", "Telangana - 500081 2345 6789 0124 VID"],
    ["AADHAAR", "Ramesh 2345 6789 0124 98480 12345"],
    ["AADHAAR", "2 3 4 5 6 7 8 9 0 1 2 4"],
    ["PAN", "A B C D E 1 2 3 4 F"],
    ["PASSPORT", "Z1234560"],
    ["PHONE", "040-23456789"],
    ["PHONE", "+91 984 801 2345"],
    ["PHONE", "9848 012 345"],
    ["PHONE", "+44 20 7946 0958"],
    ["BANK_ACCOUNT", "A/C No 5010 0123 4567 89"],
    ["DATE_OF_BIRTH", "Date of Birth: 12-May-1990"],
    ["DATE_OF_BIRTH", "DOB 12.05.1990"],
    ["DATE_OF_BIRTH", "Date of Birth (DD/MM/YYYY): 12/05/1990"],
  ])("finds %s in “%s”", (type, text) => {
    expect(detects(type, text)).toBe(true);
  });

  test.each([
    ["AADHAAR", "4111 1111 1111 1111 12"],
    ["AADHAAR", "Year 2022 2023 2024 2025 2026"],
    ["BANK_ACCOUNT", "Account opened 12-05-2024 10 30 45"],
  ])("finds no %s in “%s”", (type, text) => {
    expect(detects(type, text)).toBe(false);
  });

  test("takes a bank account number with all its groups, and not the amount after it", () => {
    const numbers = (text: string) => [...text.matchAll(PATTERNS.BANK_ACCOUNT!.regex)].map((m) => m[0]);
    expect(numbers("Account 123456789-0123")).toEqual(["123456789-0123"]);
    expect(numbers("Account 123456789012 500.00")).toEqual(["123456789012"]);
    expect(numbers("Account 123456789 12345678")).toEqual(["123456789 12345678"]);
    expect(numbers("Account 123456789012 05/04/2024")).toEqual(["123456789012"]);
  });

  test("names every page of a value, reads form fields, and says which pages have no text", () => {
    const field = heldTexts([{ fieldType: "Tx", fieldName: "form[0].DateOfBirth[0]", fieldValue: "12/05/1990" }, { subtype: "Text", contentsObj: { str: "ABCDE1234F" } }]);
    const { findings, unread } = check(
      [
        { page: 1, text: "Permanent account number ABCDE1234F", held: [], tiny: 0 },
        { page: 2, text: "", held: field, tiny: 0 },
      ],
      {}
    );
    expect(findings.map((f) => [f.type, f.pages])).toEqual([["PAN", [1, 2]], ["DATE_OF_BIRTH", [2]]]);
    expect(unread).toEqual([2]);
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
