import { describe, expect, test } from "bun:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as XLSX from "xlsx";
import {
  comparePdfs,
  createPdf,
  editPdfText,
  excelToPdf,
  fingerprint,
  pdfToExcel,
  pdfToWord,
  repairPdf,
} from "./document-ops.ts";
import { extractText } from "./core.ts";
import { OPS } from "@/lib/ops";
import { openPdf } from "./pdf-runtime.ts";

async function textPdf(text: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 200]);
  page.drawText(text, { x: 24, y: 120, size: 14, font });
  return await doc.save();
}

describe("portable document operations", () => {
  test("fingerprints bytes deterministically", async () => {
    const result = await fingerprint(new TextEncoder().encode("abc"));
    expect(result.sha256).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    expect(result.sha1).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  });

  test("creates and repairs a PDF", async () => {
    const created = await createPdf("# Hello\n\n**Pulp** parity");
    expect((await PDFDocument.load(created)).getPageCount()).toBe(1);
    const repaired = await repairPdf(created);
    expect((await PDFDocument.load(repaired)).getPageCount()).toBe(1);
  });

  test("₹ can be read again in every PDF pulp writes", async () => {
    const xlsx = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(xlsx, XLSX.utils.aoa_to_sheet([["Price"], ["₹1,250.50"]]), "Data");
    const written = await createPdf("# Rent ₹12,000\n\nand ₹99");
    const made = [
      written,
      await excelToPdf(new Uint8Array(XLSX.write(xlsx, { type: "array", bookType: "xlsx" }))),
      await OPS.watermark!.run(await textPdf("page"), { text: "PAID ₹500", size: 20 }),
      await OPS.headerFooter!.run(await textPdf("page"), { header: "Due ₹5", footer: "₹6" }),
    ];
    const texts = await Promise.all(made.map(async (pdf) => (await extractText(pdf))[0]!.text.replaceAll("₹ ", "₹")));
    expect(texts).toEqual(["Rent ₹12,000 and ₹99", "Price ₹1,250.50", "page PAID ₹500", "page Due ₹5 ₹6"]);

    // the amount goes on where the sign ends
    const { items } = await (await (await openPdf(written)).getPage(1)).getTextContent();
    const runs = items.filter((item) => "str" in item && item.str.trim() !== "") as { str: string; width: number; transform: number[] }[];
    const sign = runs.findIndex((run) => run.str === "₹");
    expect(runs[sign]!.transform[4]! + runs[sign]!.width).toBeCloseTo(runs[sign + 1]!.transform[4]!, 1);
  });

  test("compares sentence-level text", async () => {
    const left = await textPdf("Same sentence. Old sentence.");
    const right = await textPdf("Same sentence. New sentence.");
    const diffs = await comparePdfs(left, right);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]!.same).toBe(false);
    expect(diffs[0]!.removed).toContain("Old sentence.");
    expect(diffs[0]!.added).toContain("New sentence.");
  });

  test("compare keeps all document work within the requested cap", async () => {
    let active = 0;
    let peak = 0;
    const work = async <T>(result: T): Promise<T> => {
      active++;
      peak = Math.max(peak, active);
      await Bun.sleep(2);
      active--;
      return result;
    };
    const loadDocument = async (bytes: Uint8Array) =>
      await work({
        numPages: 2,
        getPage: async (page: number) =>
          await work({
            getTextContent: async () =>
              await work({ items: [{ str: `${bytes[0]} page ${page}.` }] }),
          }),
      });

    const diffs = await comparePdfs(new Uint8Array([1]), new Uint8Array([2]), 1, loadDocument);

    expect(peak).toBe(1);
    expect(diffs.map((diff) => diff.page)).toEqual([1, 2]);
  });

  test("serial and default compare results are deeply equal", async () => {
    const left = await textPdf("Same sentence. Old sentence.");
    const right = await textPdf("Same sentence. New sentence.");

    expect(await comparePdfs(left, right, 1)).toEqual(await comparePdfs(left, right));
  });

  test("edits matching text runs", async () => {
    const result = await editPdfText(await textPdf("Hello Pulp"), [
      { find: "Pulp", replace: "CLI" },
    ]);
    expect(result.edits).toBe(1);
    const { items } = await (await (await openPdf(result.bytes)).getPage(1)).getTextContent();
    // the old word is gone, not covered
    expect(items.map((item) => ("str" in item ? item.str : "")).join("").trim()).toBe("Hello CLI");
  });

  test("names the page where words drawn as one object stay", async () => {
    const doc = await PDFDocument.load(await textPdf("Hello Pulp"));
    const [stamp] = await doc.embedPdf(await textPdf("Stamp Pulp"));
    doc.getPage(0).drawPage(stamp!, { x: 0, y: -60 });
    const both = await editPdfText(await doc.save(), [{ find: "Pulp", replace: "CLI" }]);
    expect(both.edits).toBe(1);
    expect(both.left).toEqual([1]);
    const plain = await editPdfText(await textPdf("Hello Pulp"), [{ find: "Pulp", replace: "Pulp 2" }]);
    expect(plain.left).toEqual([]);
  });

  test("amounts stay numeric under their headings even across a blank debit or credit", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    for (const [i, row] of [["Item", "Debit", "Credit"], ["Fare", "$1,234.50", ""], ["Rebate", "", "USD 125.30"]].entries()) {
      row.forEach((text, j) => { if (text) page.drawText(text, { x: 50 + j * 150, y: 650 - i * 30, size: 12 }); });
    }
    const result = XLSX.read(await pdfToExcel(await doc.save()), { type: "array", cellNF: true }).Sheets["Page 1"]!;
    expect(result.B2.v).toBe(1234.5);
    expect(result.B2.z).toContain("$");
    expect(result.B3).toBeUndefined();
    expect(result.C3.v).toBe(125.3);
    expect(result.C3.z).toContain("USD");
  });

  test("converts Excel to PDF and PDF to Excel", async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["name", "value"],
        ["pulp", 32],
      ]),
      "Data"
    );
    const xlsx = new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));
    const pdf = await excelToPdf(xlsx, "Data");
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);

    const roundTrip = await pdfToExcel(await textPdf("alpha beta"));
    const parsed = XLSX.read(roundTrip, { type: "array" });
    expect(parsed.SheetNames).toEqual(["Page 1"]);
  });

  test("converts PDF text to a DOCX archive", async () => {
    const docx = await pdfToWord(await textPdf("Hello document"));
    expect(Array.from(docx.slice(0, 2))).toEqual([0x50, 0x4b]);
  });
});
