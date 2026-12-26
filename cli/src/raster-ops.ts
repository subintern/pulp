// Silent canvas-backed Pulp operations for Bun.
//
// @napi-rs/canvas supplies the Canvas API pdf.js expects without introducing a
// browser or uploading bytes anywhere.

import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { loadHeadlessPdfjs, openPdf, warmNativeRuntime } from "./pdf-runtime.ts";
import { DEFAULT_MAX_PARALLEL, mapPool } from "./concurrency.ts";

export interface ImageInput {
  name: string;
  bytes: Uint8Array;
}

export interface RenderedImage {
  page: number;
  bytes: Uint8Array;
  extension: "png" | "jpg";
  width: number;
  height: number;
}

async function renderPage(
  page: Awaited<ReturnType<Awaited<ReturnType<typeof openPdf>>["getPage"]>>,
  scale: number
): Promise<{ canvas: Canvas; width: number; height: number }> {
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.ceil(viewport.width));
  const height = Math.max(1, Math.ceil(viewport.height));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  await page.render({
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport,
  }).promise;
  return { canvas, width, height };
}

/** `quality` runs from 1 to 100: the native canvas reads a browser's 0.92 as quality 1, a blocky smear. */
function jpegOf(canvas: Canvas, quality: number): Uint8Array {
  return new Uint8Array(canvas.toBuffer("image/jpeg", quality));
}

function encoded(canvas: Canvas, format: "png" | "jpeg"): Uint8Array {
  return format === "png" ? new Uint8Array(canvas.toBuffer("image/png")) : jpegOf(canvas, 92);
}

export async function pdfToImages(
  bytes: Uint8Array,
  options: { format?: "png" | "jpeg"; dpi?: number } = {},
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<RenderedImage[]> {
  const format = options.format ?? "png";
  const dpi = options.dpi ?? 144;
  if (!Number.isFinite(dpi) || dpi < 36 || dpi > 1200) {
    throw new Error("dpi must be between 36 and 1200");
  }
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  return await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    onPage?.(pageNumber, pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    const rendered = await renderPage(page, dpi / 72);
    return {
      page: pageNumber,
      bytes: encoded(rendered.canvas, format),
      extension: format === "png" ? "png" as const : "jpg" as const,
      width: rendered.width,
      height: rendered.height,
    };
  });
}

function isJpeg(name: string, bytes: Uint8Array): boolean {
  return /\.(jpe?g)$/i.test(name) || (bytes[0] === 0xff && bytes[1] === 0xd8);
}

function isPng(name: string, bytes: Uint8Array): boolean {
  return (
    /\.png$/i.test(name) ||
    (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
  );
}

async function embeddableImage(
  doc: PDFDocument,
  input: ImageInput
): Promise<Awaited<ReturnType<PDFDocument["embedPng"]>>> {
  if (isJpeg(input.name, input.bytes)) return await doc.embedJpg(input.bytes);
  if (isPng(input.name, input.bytes)) return await doc.embedPng(input.bytes);
  const image = await loadImage(Buffer.from(input.bytes));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return await doc.embedPng(canvas.toBuffer("image/png"));
}

interface PreparedImageInput {
  format: "jpeg" | "png";
  bytes: Uint8Array;
}

async function prepareEmbeddableImage(input: ImageInput): Promise<PreparedImageInput> {
  if (isJpeg(input.name, input.bytes)) return { format: "jpeg", bytes: input.bytes };
  if (isPng(input.name, input.bytes)) return { format: "png", bytes: input.bytes };
  const image = await loadImage(Buffer.from(input.bytes));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return { format: "png", bytes: new Uint8Array(canvas.toBuffer("image/png")) };
}

export async function imagesToPdf(
  images: ImageInput[],
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  if (!images.length) throw new Error("at least one image is required");
  await warmNativeRuntime();
  const prepared = await mapPool(images, maxParallel, prepareEmbeddableImage);
  const doc = await PDFDocument.create();
  for (const input of prepared) {
    const image = input.format === "jpeg"
      ? await doc.embedJpg(input.bytes)
      : await doc.embedPng(input.bytes);
    const page = doc.addPage([image.width, image.height]);
    page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  }
  return await doc.save();
}

function transformPixels(
  canvas: Canvas,
  transform: (red: number, green: number, blue: number) => [number, number, number]
) {
  const context = canvas.getContext("2d");
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const [red, green, blue] = transform(
      pixels.data[i]!,
      pixels.data[i + 1]!,
      pixels.data[i + 2]!
    );
    pixels.data[i] = red;
    pixels.data[i + 1] = green;
    pixels.data[i + 2] = blue;
  }
  context.putImageData(pixels, 0, 0);
}

export async function invertPdf(
  bytes: Uint8Array,
  grayscale = false,
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const renderedPages = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    onPage?.(pageNumber, pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const { canvas } = await renderPage(page, 2);
    transformPixels(canvas, (red, green, blue) => {
      const inverted: [number, number, number] = [255 - red, 255 - green, 255 - blue];
      if (!grayscale) return inverted;
      const gray = Math.round(
        inverted[0] * 0.2126 + inverted[1] * 0.7152 + inverted[2] * 0.0722
      );
      return [gray, gray, gray];
    });
    return {
      width: base.width,
      height: base.height,
      jpeg: jpegOf(canvas, 92),
    };
  });

  const output = await PDFDocument.create();
  for (const rendered of renderedPages) {
    const image = await output.embedJpg(rendered.jpeg);
    output.addPage([rendered.width, rendered.height]).drawImage(image, {
      x: 0,
      y: 0,
      width: rendered.width,
      height: rendered.height,
    });
  }
  return await output.save();
}

export type ScanPreset = "original" | "enhance" | "grayscale" | "bw";

const SCAN_PRESETS: Record<
  ScanPreset,
  { grayscale: boolean; brightness: number; contrast: number }
> = {
  original: { grayscale: false, brightness: 100, contrast: 100 },
  enhance: { grayscale: false, brightness: 112, contrast: 148 },
  grayscale: { grayscale: true, brightness: 108, contrast: 158 },
  bw: { grayscale: true, brightness: 130, contrast: 195 },
};

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export async function scanImagesToPdf(
  images: ImageInput[],
  preset: ScanPreset = "enhance",
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  if (!images.length) throw new Error("at least one image is required");
  const config = SCAN_PRESETS[preset];
  if (!config) throw new Error(`unknown scan preset "${preset}"`);
  await warmNativeRuntime();
  const processed = await mapPool(images, maxParallel, async (input, index) => {
    onPage?.(index + 1, images.length);
    const image = await loadImage(Buffer.from(input.bytes));
    const canvas = createCanvas(image.width, image.height);
    canvas.getContext("2d").drawImage(image, 0, 0);
    transformPixels(canvas, (red, green, blue) => {
      if (config.grayscale) {
        const gray = red * 0.2126 + green * 0.7152 + blue * 0.0722;
        red = gray;
        green = gray;
        blue = gray;
      }
      const brightness = config.brightness / 100;
      const contrast = config.contrast / 100;
      return [
        clampByte((red * brightness - 128) * contrast + 128),
        clampByte((green * brightness - 128) * contrast + 128),
        clampByte((blue * brightness - 128) * contrast + 128),
      ];
    });
    return jpegOf(canvas, 90);
  });

  const output = await PDFDocument.create();
  const a4: [number, number] = [595.28, 841.89];
  for (const jpeg of processed) {
    const embedded = await output.embedJpg(jpeg);
    const scale = Math.min(a4[0] / embedded.width, a4[1] / embedded.height);
    const width = embedded.width * scale;
    const height = embedded.height * scale;
    output.addPage(a4).drawImage(embedded, {
      x: (a4[0] - width) / 2,
      y: (a4[1] - height) / 2,
      width,
      height,
    });
  }
  return await output.save();
}

export async function unlockPdf(
  bytes: Uint8Array,
  password: string,
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const pdf = await openPdf(bytes, password);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const renderedPages = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    onPage?.(pageNumber, pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const { canvas } = await renderPage(page, 2);
    return {
      width: base.width,
      height: base.height,
      jpeg: jpegOf(canvas, 95),
    };
  });

  const output = await PDFDocument.create();
  for (const rendered of renderedPages) {
    const image = await output.embedJpg(rendered.jpeg);
    output.addPage([rendered.width, rendered.height]).drawImage(image, {
      x: 0,
      y: 0,
      width: rendered.width,
      height: rendered.height,
    });
  }
  return await output.save();
}

export interface RedactionBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RedactOptions {
  boxes?: RedactionBox[];
  matches?: string[];
  regex?: boolean;
  ignoreCase?: boolean;
}

export interface RedactResult {
  bytes: Uint8Array;
  redactions: number;
  pages: number;
}

function normalizedBox(box: RedactionBox): RedactionBox {
  if (!Number.isInteger(box.page) || box.page < 1) throw new Error("redaction page must be >= 1");
  for (const [label, value] of Object.entries({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
  })) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`redaction ${label} must be between 0 and 1`);
    }
  }
  if (box.width <= 0 || box.height <= 0) throw new Error("redaction box cannot be empty");
  if (box.x + box.width > 1 || box.y + box.height > 1) {
    throw new Error("redaction box extends beyond the page");
  }
  return box;
}

function matchExpressions(options: RedactOptions): RegExp[] {
  return (options.matches ?? []).map((match) => {
    if (!match) throw new Error("redaction match cannot be empty");
    if (options.regex) return new RegExp(match, options.ignoreCase ? "gi" : "g");
    return new RegExp(
      match.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      options.ignoreCase ? "gi" : "g"
    );
  });
}

export async function redactPdf(
  bytes: Uint8Array,
  options: RedactOptions,
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<RedactResult> {
  const source = await openPdf(bytes);
  const pageNumbers = Array.from({ length: source.numPages }, (_, index) => index + 1);
  const boxesByPage = new Map<number, RedactionBox[]>();
  for (const input of options.boxes ?? []) {
    const box = normalizedBox(input);
    if (box.page > source.numPages) throw new Error(`PDF has no page ${box.page}`);
    boxesByPage.set(box.page, [...(boxesByPage.get(box.page) ?? []), box]);
  }

  const expressionSpecs = matchExpressions(options).map((expression) => ({
    source: expression.source,
    flags: expression.flags,
  }));
  if (expressionSpecs.length) {
    const pdfjs = await loadHeadlessPdfjs();
    const matchedBoxes = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
      const page = await source.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: {
        start: number;
        end: number;
        item: Extract<(typeof content.items)[number], { str: string }>;
      }[] = [];
      let pageText = "";
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const text = item.str.trim();
        if (pageText) pageText += " ";
        const start = pageText.length;
        pageText += text;
        items.push({ start, end: pageText.length, item });
      }

      const matchedItems = new Set<(typeof items)[number]>();
      for (const spec of expressionSpecs) {
        const expression = new RegExp(spec.source, spec.flags);
        let match: RegExpExecArray | null;
        while ((match = expression.exec(pageText)) !== null) {
          const start = match.index;
          const end = start + match[0].length;
          for (const mapped of items) {
            if (mapped.end > start && mapped.start < end) matchedItems.add(mapped);
          }
          if (!match[0].length) expression.lastIndex++;
        }
      }

      return [...matchedItems].map((mapped) => {
        const transform = pdfjs.Util.transform(
          viewport.transform,
          mapped.item.transform as number[]
        );
        const height = Math.max(1, Math.hypot(transform[2]!, transform[3]!));
        const x = Math.max(0, transform[4]! - 1);
        const y = Math.max(0, transform[5]! - height - 1);
        const width = Math.min(viewport.width - x, (mapped.item.width as number) + 2);
        return {
          page: pageNumber,
          x: x / viewport.width,
          y: y / viewport.height,
          width: width / viewport.width,
          height: Math.min(viewport.height - y, height + 2) / viewport.height,
        };
      });
    });
    for (let index = 0; index < matchedBoxes.length; index++) {
      const pageNumber = index + 1;
      if (matchedBoxes[index]!.length) {
        boxesByPage.set(pageNumber, [
          ...(boxesByPage.get(pageNumber) ?? []),
          ...matchedBoxes[index]!,
        ]);
      }
    }
  }

  const redactions = [...boxesByPage.values()].reduce((total, boxes) => total + boxes.length, 0);
  if (!redactions) throw new Error("no redaction boxes or matching text found");

  const renderedPages = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const boxes = boxesByPage.get(pageNumber) ?? [];
    if (!boxes.length) return null;
    onPage?.(pageNumber, source.numPages);
    const page = await source.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const { canvas } = await renderPage(page, 3);
    const context = canvas.getContext("2d");
    context.fillStyle = "#000000";
    for (const box of boxes) {
      context.fillRect(
        box.x * canvas.width,
        box.y * canvas.height,
        box.width * canvas.width,
        box.height * canvas.height
      );
    }
    return {
      width: base.width,
      height: base.height,
      jpeg: jpegOf(canvas, 95),
    };
  });

  const original = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const output = await PDFDocument.create();
  let touchedPages = 0;
  for (let index = 0; index < renderedPages.length; index++) {
    const rendered = renderedPages[index];
    if (!rendered) {
      const [copied] = await output.copyPages(original, [index]);
      output.addPage(copied!);
      continue;
    }
    touchedPages++;
    const image = await output.embedJpg(rendered.jpeg);
    output.addPage([rendered.width, rendered.height]).drawImage(image, {
      x: 0,
      y: 0,
      width: rendered.width,
      height: rendered.height,
    });
  }
  return { bytes: await output.save(), redactions, pages: touchedPages };
}

export interface OcrPage {
  page: number;
  text: string;
}

export class MissingTesseract extends Error {
  constructor() {
    super("tesseract not found — install it (`brew install tesseract`) to use OCR");
    this.name = "MissingTesseract";
  }
}

function tesseractBinary(): string {
  for (const candidate of [
    process.env.PULP_TESSERACT,
    "tesseract",
    "/opt/homebrew/bin/tesseract",
    "/usr/local/bin/tesseract",
  ]) {
    if (!candidate) continue;
    try {
      const probe = Bun.spawnSync([candidate, "--version"], { stdout: "pipe", stderr: "pipe" });
      if (probe.success) return candidate;
    } catch {}
  }
  throw new MissingTesseract();
}

export async function ocrPdf(
  bytes: Uint8Array,
  lang = "eng",
  onProgress?: (page: number, total: number, status: string, progress?: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<OcrPage[]> {
  const tesseract = tesseractBinary();
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  return await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    onProgress?.(pageNumber, pdf.numPages, "rendering");
    const page = await pdf.getPage(pageNumber);
    const { canvas } = await renderPage(page, 2);
    onProgress?.(pageNumber, pdf.numPages, "recognizing");
    const processResult = Bun.spawn(
      [tesseract, "stdin", "stdout", "-l", lang],
      {
        stdin: canvas.toBuffer("image/png"),
        stdout: "pipe",
        stderr: "pipe",
      }
    );
    const [exitCode, stdout, stderr] = await Promise.all([
      processResult.exited,
      new Response(processResult.stdout).arrayBuffer(),
      new Response(processResult.stderr).text(),
    ]);
    if (exitCode !== 0) {
      const message = stderr.trim();
      throw new Error(`tesseract failed on page ${pageNumber}${message ? `: ${message}` : ""}`);
    }
    return {
      page: pageNumber,
      text: new TextDecoder().decode(stdout).trim(),
    };
  });
}
