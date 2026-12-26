import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { encryptPdf } from "@/lib/encrypt";
import {
  imagesToPdf,
  invertPdf,
  ocrPdf,
  pdfToImages,
  redactPdf,
  scanImagesToPdf,
  unlockPdf,
} from "./raster-ops.ts";
import { openPdf } from "./pdf-runtime.ts";

function samplePng(): Uint8Array {
  const canvas = createCanvas(80, 60);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, 80, 60);
  context.fillStyle = "#222222";
  context.fillRect(10, 10, 40, 20);
  return new Uint8Array(canvas.toBuffer("image/png"));
}

async function secretPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText("PUBLIC SECRET", { x: 30, y: 100, size: 18, font });
  return await doc.save();
}

async function separatedCardPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 200]);
  for (const [index, text] of ["4111", "1111", "1111", "1111"].entries()) {
    page.drawText(text, { x: 30 + index * 45, y: 100, size: 18, font });
  }
  return await doc.save();
}

async function allText(bytes: Uint8Array): Promise<string> {
  const pdf = await openPdf(bytes);
  const output: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const content = await (await pdf.getPage(pageNumber)).getTextContent();
    output.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return output.join("\n");
}

describe("canvas-backed operations", () => {
  test("builds a PDF from images and renders it back to PNG", async () => {
    const pdf = await imagesToPdf([{ name: "sample.png", bytes: samplePng() }]);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const images = await pdfToImages(pdf, { format: "png", dpi: 72 });
    expect(images).toHaveLength(1);
    expect(Array.from(images[0]!.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  test("a phone photo stands upright and leaves its camera data behind", async () => {
    const jpeg = createCanvas(80, 60).toBuffer("image/jpeg", 90);
    // EXIF with one entry: the picture is turned by a quarter
    const exif = [0xff, 0xe1, 0, 34, ...Buffer.from("Exif\0\0MM"), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const photo = new Uint8Array([...jpeg.subarray(0, 2), ...exif, ...jpeg.subarray(2)]);
    const pdf = await imagesToPdf([{ name: "IMG_0001.jpg", bytes: photo }]);
    expect((await PDFDocument.load(pdf)).getPage(0).getSize()).toEqual({ width: 60, height: 80 });
    expect(Buffer.from(pdf).includes("Exif")).toBe(false);
  });

  test("creates enhanced scans and inverted PDFs", async () => {
    const scan = await scanImagesToPdf([{ name: "sample.png", bytes: samplePng() }], "enhance");
    expect((await PDFDocument.load(scan)).getPageCount()).toBe(1);
    const inverted = await invertPdf(scan, true);
    expect((await PDFDocument.load(inverted)).getPageCount()).toBe(1);
  });

  test("a match on one page makes every page a picture", async () => {
    const doc = await PDFDocument.load(await secretPdf());
    doc.addPage([300, 200]).drawText("ANOTHER PAGE");
    const result = await redactPdf(await doc.save(), { matches: ["SECRET"] });
    expect(result.redactions).toBe(1);
    expect(result.pages).toBe(2);
    expect((await allText(result.bytes)).trim()).toBe("");
  });

  test("matches and redacts text spanning adjacent PDF text runs", async () => {
    const result = await redactPdf(await separatedCardPdf(), {
      matches: ["4111 1111 1111 1111"],
    });
    expect(result.redactions).toBe(1);
    expect(await allText(result.bytes)).toBe("");
  });

  test("password protection preserves literal PDF strings and document IDs", async () => {
    const doc = await PDFDocument.load(await secretPdf());
    doc.context.trailerInfo.ID = doc.context.obj([PDFString.of("original-id"), PDFString.of("revision-id")]);
    doc.context.lookup(doc.context.trailerInfo.Info!, PDFDict).set(PDFName.of("Title"), PDFString.of("Intake form"));
    const encrypted = await encryptPdf(await doc.save(), "open-this", "owner-pass");
    const opened = await openPdf(encrypted, "open-this");
    expect((await opened.getMetadata()).info).toMatchObject({ Title: "Intake form" });
    await opened.destroy();
  });

  test("unlocks an encrypted PDF into flat image pages", async () => {
    const encrypted = await encryptPdf(await secretPdf(), "hunter2");
    const unlocked = await unlockPdf(encrypted, "hunter2");
    expect((await PDFDocument.load(unlocked)).isEncrypted).toBe(false);
    expect(await allText(unlocked)).toBe("");
  });

  test("JPEG output stays close to a clean render in every operation", async () => {
    // Mean error over the pixels of thin lines. The lowest JPEG quality smears them into blocks.
    const doc = await PDFDocument.create();
    const drawing = doc.addPage([300, 200]);
    for (let i = 0; i < 24; i++) {
      drawing.drawLine({ start: { x: 20 + i * 11, y: 30 }, end: { x: 25 + i * 11, y: 170 }, thickness: 1 + (i % 3) });
    }
    const source = await doc.save();
    const rgba = async (bytes: Uint8Array) => {
      const image = await loadImage(Buffer.from(bytes));
      const context = createCanvas(600, 400).getContext("2d");
      context.drawImage(image, 0, 0, 600, 400);
      return context.getImageData(0, 0, 600, 400).data;
    };
    const png = async (pdf: Uint8Array) => rgba((await pdfToImages(pdf, { dpi: 144 }))[0]!.bytes);
    const clean = await png(source);
    const error = (got: Uint8ClampedArray, inverted = false) => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < clean.length; i += 4) {
        if (clean[i] === 255) continue;
        sum += Math.abs((inverted ? 255 - clean[i]! : clean[i]!) - got[i]!);
        count++;
      }
      return sum / count;
    };
    const scanned = await scanImagesToPdf([{ name: "p.png", bytes: (await pdfToImages(source, { dpi: 144 }))[0]!.bytes }], "original");
    expect(scanned.byteLength).toBeGreaterThan(15_000);
    expect(error(await png(await unlockPdf(await encryptPdf(source, "pw"), "pw")))).toBeLessThan(8);
    expect(error(await png(await redactPdf(source, { boxes: [{ page: 1, x: 0, y: 0, width: 0.01, height: 0.01 }] }).then((r) => r.bytes)))).toBeLessThan(8);
    expect(error(await png(await invertPdf(source)), true)).toBeLessThan(8);
    expect(error(await rgba((await pdfToImages(source, { format: "jpeg", dpi: 144 }))[0]!.bytes))).toBeLessThan(8);
  });

  test("runs asynchronous Tesseract workers with stable page results", async () => {
    const directory = await mkdtemp(join(tmpdir(), "pulp-ocr-test-"));
    const binary = join(directory, "fake-tesseract");
    const log = join(directory, "calls.log");
    await Bun.write(binary, `#!/bin/sh
if [ "$1" = "--version" ]; then
  printf 'fake tesseract 1.0\\n'
  exit 0
fi
printf 'start\\n' >> ${JSON.stringify(log)}
sleep 0.1
cat >/dev/null
printf 'end\\n' >> ${JSON.stringify(log)}
printf 'recognized\\n'
`);
    await chmod(binary, 0o755);

    const previousBinary = process.env.PULP_TESSERACT;
    process.env.PULP_TESSERACT = binary;
    try {
      const doc = await PDFDocument.create();
      doc.addPage([80, 60]);
      doc.addPage([80, 60]);
      doc.addPage([80, 60]);
      const pages = await ocrPdf(await doc.save(), "eng", undefined, 2);
      expect(pages).toEqual([
        { page: 1, text: "recognized" },
        { page: 2, text: "recognized" },
        { page: 3, text: "recognized" },
      ]);
      const events = (await Bun.file(log).text()).trim().split("\n");
      expect(events.slice(0, 2)).toEqual(["start", "start"]);
    } finally {
      if (previousBinary === undefined) delete process.env.PULP_TESSERACT;
      else process.env.PULP_TESSERACT = previousBinary;
      await rm(directory, { recursive: true, force: true });
    }
  });
});
