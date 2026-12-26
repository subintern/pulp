// Silent canvas-backed Pulp operations for Bun.
//
// @napi-rs/canvas supplies the Canvas API pdf.js expects without introducing a
// browser or uploading bytes anywhere.

import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { allBlack, blackBoxes, pixelsOf, type Black, type Mark } from "@/lib/marks";
import { bareJpeg, jpegTurned } from "@/lib/ops";
import { setPdfjs } from "@/lib/pdf";
import { NOT_KEPT, onlyPictures, pack, PHOTO, picturePdf, sharpness } from "@/lib/picture-pdf";
import { findAll, wordRule, type Rule } from "@/lib/text";
import { loadHeadlessPdfjs, offStdout, openPdf, warmNativeRuntime } from "./pdf-runtime.ts";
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
  const jpeg = isJpeg(input.name, input.bytes);
  if (jpeg && !jpegTurned(input.bytes)) return { format: "jpeg", bytes: bareJpeg(input.bytes) };
  if (!jpeg && isPng(input.name, input.bytes)) return { format: "png", bytes: input.bytes };
  const image = await loadImage(Buffer.from(input.bytes)); // the right way up
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  if (jpeg) return { format: "jpeg", bytes: jpegOf(canvas, 94) };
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
  /** for a regex; plain words are found in any case */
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

/** Plain words are looked for as the web tool does: in any case, spacing or grouping. */
function matchRule(match: string, options: RedactOptions): Rule {
  const rule = options.regex && match ? { regex: new RegExp(match, options.ignoreCase ? "gi" : "g") } : wordRule(match, true);
  if (!rule) throw new Error("redaction match cannot be empty");
  return rule;
}

export async function redactPdf(
  bytes: Uint8Array,
  options: RedactOptions,
  onPage?: (page: number, total: number) => void,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<RedactResult> {
  const source = await openPdf(bytes);
  const pageNumbers = Array.from({ length: source.numPages }, (_, index) => index + 1);
  const marks: Mark[] = [];
  for (const input of options.boxes ?? []) {
    const box = normalizedBox(input);
    if (box.page > source.numPages) throw new Error(`PDF has no page ${box.page}`);
    marks.push({ id: marks.length, page: box.page, boxes: [{ x: box.x, y: box.y, w: box.width, h: box.height }], text: "", on: true });
  }

  const matches = options.matches ?? [];
  if (matches.length) {
    setPdfjs(loadHeadlessPdfjs());
    const file = new File([new Uint8Array(bytes)], "in.pdf", { type: "application/pdf" });
    for (const match of matches) {
      const hits = await offStdout(() => findAll(file, source.numPages, [matchRule(match, options)], undefined, undefined, true));
      if (!hits.length) throw new Error(`no text matches "${match}", so nothing was redacted (words inside pictures need --box)`);
      for (const { page, text, boxes } of hits) marks.push({ id: marks.length, page, boxes, text, from: "match", on: true });
    }
  }
  if (!marks.length) throw new Error("at least one redaction box or match is required");

  const black: Black[][] = [];
  const renderedPages = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    onPage?.(pageNumber, source.numPages);
    const page = await source.getPage(pageNumber);
    const { width, height } = page.getViewport({ scale: 1 });
    const marked = marks.filter((m) => m.page === pageNumber);
    const boxes = (black[pageNumber - 1] = blackBoxes(marked, [width, height]));
    const open = marked.find((m) => !boxes.some((b) => b.of.includes(m.id)));
    if (open) throw new Error(`can't tell where "${open.text}" stands on page ${pageNumber}, so nothing was redacted: use --box for it instead of --match`);
    const { canvas } = await renderPage(page, sharpness([width, height]));
    const context = canvas.getContext("2d");
    context.fillStyle = "#000000";
    for (const box of boxes) {
      context.fillRect(...pixelsOf(box, canvas.width, canvas.height));
    }
    return { width, height, ...(await pack(context, canvas.width, canvas.height, async () => jpegOf(canvas, PHOTO))) };
  });

  const output = picturePdf(renderedPages);
  // the check of the web tool: pictures and nothing else, and black where it was marked
  const checked = await onlyPictures(output, (picture, page) =>
    allBlack(picture, black[page - 1]!, async (jpeg) => {
      const image = await loadImage(Buffer.from(jpeg));
      const context = createCanvas(image.width, image.height).getContext("2d");
      context.drawImage(image, 0, 0);
      return context;
    })
  );
  if (checked !== source.numPages) throw new Error(NOT_KEPT);
  return { bytes: new Uint8Array(await output.arrayBuffer()), redactions: marks.length, pages: renderedPages.length };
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
