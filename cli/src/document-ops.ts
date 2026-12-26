// Silent headless equivalents for Pulp tools that do not need page rasterization.

import { basename, extname, join } from "node:path";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { rowsToPdf } from "@/lib/table-pdf";
import { loadHeadlessPdfjs, openPdf } from "./pdf-runtime.ts";
import { DEFAULT_MAX_PARALLEL, mapPool } from "./concurrency.ts";

export async function repairPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, {
    throwOnInvalidObject: false,
    updateMetadata: false,
  });
  return await doc.save({ useObjectStreams: false });
}

export interface Fingerprint {
  bytes: number;
  sha256: string;
  sha1: string;
}

async function digest(algo: "SHA-256" | "SHA-1", bytes: Uint8Array): Promise<string> {
  const result = await crypto.subtle.digest(algo, new Uint8Array(bytes));
  return Array.from(new Uint8Array(result), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function fingerprint(bytes: Uint8Array): Promise<Fingerprint> {
  const [sha256, sha1] = await Promise.all([digest("SHA-256", bytes), digest("SHA-1", bytes)]);
  return { bytes: bytes.byteLength, sha256, sha1 };
}

export interface PageDiff {
  page: number;
  added: string[];
  removed: string[];
  same: boolean;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface CompareDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getTextContent(): Promise<{ items: readonly unknown[] }>;
  }>;
}

type OpenCompareDocument = (bytes: Uint8Array) => Promise<CompareDocument>;

async function normalizedPageText(doc: CompareDocument, pageNumber: number): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .map((item) => {
      const textItem = item as { str?: unknown };
      return typeof textItem.str === "string" ? textItem.str : "";
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function comparePdfs(
  a: Uint8Array,
  b: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL,
  loadDocument: OpenCompareDocument = openPdf
): Promise<PageDiff[]> {
  const [left, right] = await mapPool([a, b], maxParallel, loadDocument);
  const count = Math.max(left.numPages, right.numPages);
  const pageNumbers = Array.from({ length: count }, (_, index) => index + 1);
  const extractionJobs = pageNumbers.flatMap((page) => {
    const jobs: { page: number; side: 0 | 1; document: CompareDocument }[] = [];
    if (page <= left.numPages) jobs.push({ page, side: 0, document: left });
    if (page <= right.numPages) jobs.push({ page, side: 1, document: right });
    return jobs;
  });
  const extracted = await mapPool(extractionJobs, maxParallel, async ({ page, side, document }) => ({
    page,
    side,
    text: await normalizedPageText(document, page),
  }));
  const pageText = pageNumbers.map(() => ["", ""]);
  for (const { page, side, text } of extracted) pageText[page - 1]![side] = text;

  return pageNumbers.map((page, index) => {
    const [leftText, rightText] = pageText[index]!;
    const leftSentences = sentences(leftText);
    const rightSentences = sentences(rightText);
    const leftSet = new Set(leftSentences);
    const rightSet = new Set(rightSentences);
    const removed = leftSentences.filter((sentence) => !rightSet.has(sentence));
    const added = rightSentences.filter((sentence) => !leftSet.has(sentence));
    return { page, added, removed, same: added.length === 0 && removed.length === 0 };
  });
}

export interface CreateOptions {
  mode?: "markdown" | "text";
  theme?: "light" | "dark";
}

interface Word {
  text: string;
  bold: boolean;
}

function tokenize(line: string): Word[] {
  const words: Word[] = [];
  let bold = false;
  for (const segment of line.split("**")) {
    for (const word of segment.split(/\s+/)) {
      if (word) words.push({ text: word, bold });
    }
    bold = !bold;
  }
  return words;
}

export async function createPdf(source: string, options: CreateOptions = {}): Promise<Uint8Array> {
  const mode = options.mode ?? "markdown";
  const theme = options.theme ?? "light";
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const [width, height] = [595.28, 841.89];
  const margin = 56;
  const maxWidth = width - margin * 2;
  const dark = theme === "dark";
  const ink = dark ? rgb(0.88, 0.88, 0.86) : rgb(0.1, 0.1, 0.1);
  const paper = dark ? rgb(0.07, 0.07, 0.07) : null;

  const addPage = () => {
    const next = doc.addPage([width, height]);
    if (paper) next.drawRectangle({ x: 0, y: 0, width, height, color: paper });
    return next;
  };

  let page = addPage();
  let y = height - margin;
  const ensureRoom = (lineHeight: number) => {
    if (y - lineHeight < margin) {
      page = addPage();
      y = height - margin;
    }
  };
  const writeWords = (words: Word[], size: number, indent = 0) => {
    const space = font.widthOfTextAtSize(" ", size);
    const lineHeight = size * 1.45;
    let x = margin + indent;
    ensureRoom(lineHeight);
    if (!words.length) {
      y -= lineHeight;
      return;
    }
    for (const word of words) {
      const activeFont = word.bold ? boldFont : font;
      const wordWidth = activeFont.widthOfTextAtSize(word.text, size);
      if (x + wordWidth > margin + maxWidth && x > margin + indent) {
        y -= lineHeight;
        x = margin + indent;
        ensureRoom(lineHeight);
      }
      page.drawText(word.text, { x, y: y - size, size, font: activeFont, color: ink });
      x += wordWidth + space;
    }
    y -= lineHeight;
  };

  for (const raw of source.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (mode === "text") {
      writeWords(
        line
          .split(/\s+/)
          .filter(Boolean)
          .map((text) => ({ text, bold: false })),
        11
      );
      continue;
    }
    if (!line.trim()) {
      y -= 8;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const size = heading[1]!.length === 1 ? 22 : heading[1]!.length === 2 ? 16 : 13;
      y -= 6;
      writeWords(tokenize(heading[2]!).map((word) => ({ ...word, bold: true })), size);
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      ensureRoom(16);
      page.drawText("•", { x: margin, y: y - 11, size: 11, font, color: ink });
      writeWords(tokenize(bullet[1]!), 11, 14);
      continue;
    }
    writeWords(tokenize(line), 11);
  }

  return await doc.save();
}

export async function excelToPdf(bytes: Uint8Array, sheetName?: string): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(bytes, { type: "array" });
  const selected = sheetName ?? workbook.SheetNames[0];
  if (!selected || !workbook.Sheets[selected]) {
    throw new Error(
      sheetName
        ? `no sheet named "${sheetName}" (have: ${workbook.SheetNames.join(", ")})`
        : "the workbook has no sheets"
    );
  }
  const rows = XLSX.utils
    .sheet_to_json<unknown[]>(workbook.Sheets[selected], {
      header: 1,
      blankrows: false,
      defval: "",
    })
    .map((row) => row.map((cell) => (cell == null ? "" : String(cell))));
  if (!rows.length) throw new Error(`sheet "${selected}" is empty`);
  return await rowsToPdf(rows);
}

interface PositionedText {
  x: number;
  /** counted up the page, as shown */
  y: number;
  width: number;
  height: number;
  text: string;
}

async function positionedPageText(
  doc: Awaited<ReturnType<typeof openPdf>>,
  pageNumber: number
): Promise<PositionedText[]> {
  const { Util } = await loadHeadlessPdfjs();
  const page = await doc.getPage(pageNumber);
  const shown = page.getViewport({ scale: 1 }).transform;
  const content = await page.getTextContent();
  const items: PositionedText[] = [];
  for (const item of content.items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const transform = item.transform as number[];
    const [, , , , x, y] = Util.transform(shown, transform) as number[];
    items.push({
      x: x!,
      y: -y!,
      width: item.width as number,
      height: Math.hypot(transform[0]!, transform[1]!),
      text: item.str,
    });
  }
  return items;
}

function rowsFromPositionedText(items: PositionedText[]): PositionedText[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedText[][] = [];
  let currentY: number | null = null;
  let row: PositionedText[] = [];
  const flush = () => {
    if (row.length) rows.push(row.sort((a, b) => a.x - b.x));
    row = [];
  };
  for (const item of sorted) {
    if (
      currentY === null ||
      Math.abs(item.y - currentY) <= Math.max(3, item.height * 0.6)
    ) {
      row.push(item);
      currentY = currentY === null ? item.y : (currentY + item.y) / 2;
    } else {
      flush();
      row = [item];
      currentY = item.y;
    }
  }
  flush();
  return rows;
}

/** The pieces of a line as one text, with a space where the page shows one. */
function lineText(row: PositionedText[]): string {
  return row
    .map((cell, i) => {
      const before = row[i - 1];
      return (before && cell.x - before.x - before.width > cell.height * 0.15 ? " " : "") + cell.text;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export async function pdfToExcel(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const pageRows = await mapPool(pageNumbers, maxParallel, async (page) =>
    rowsFromPositionedText(await positionedPageText(pdf, page)).map((row) => row.map((cell) => cell.text.trim()))
  );
  const workbook = XLSX.utils.book_new();
  for (let index = 0; index < pageRows.length; index++) {
    const rows = pageRows[index]!;
    const worksheet = XLSX.utils.aoa_to_sheet(rows.length ? rows : [[""]]);
    XLSX.utils.book_append_sheet(workbook, worksheet, `Page ${index + 1}`.slice(0, 31));
  }
  const output = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  return new Uint8Array(output);
}

export async function pdfToWord(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const docx = await import("docx");
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const pageLines = await mapPool(pageNumbers, maxParallel, async (page) =>
    rowsFromPositionedText(await positionedPageText(pdf, page))
      .map(lineText)
      .filter(Boolean)
  );
  const paragraphs: InstanceType<typeof docx.Paragraph>[] = [];
  for (let index = 0; index < pageLines.length; index++) {
    for (const line of pageLines[index]!) {
      paragraphs.push(new docx.Paragraph({ children: [new docx.TextRun(line)] }));
    }
    if (index < pageLines.length - 1) {
      paragraphs.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
    }
  }
  const document = new docx.Document({ sections: [{ children: paragraphs }] });
  return new Uint8Array(await docx.Packer.toBuffer(document));
}

export interface TextReplacement {
  find: string;
  replace: string;
  regex?: boolean;
  ignoreCase?: boolean;
  page?: number;
}

export interface EditResult {
  bytes: Uint8Array;
  edits: number;
}

function replaceText(
  text: string,
  replacement: TextReplacement
): { text: string; changed: boolean } {
  if (replacement.regex) {
    const expression = new RegExp(replacement.find, replacement.ignoreCase ? "gi" : "g");
    const next = text.replace(expression, replacement.replace);
    return { text: next, changed: next !== text };
  }
  if (!replacement.find) throw new Error("replacement search text cannot be empty");
  const flags = replacement.ignoreCase ? "gi" : "g";
  const escaped = replacement.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const next = text.replace(new RegExp(escaped, flags), replacement.replace);
  return { text: next, changed: next !== text };
}

export async function editPdfText(
  bytes: Uint8Array,
  replacements: TextReplacement[],
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<EditResult> {
  if (!replacements.length) throw new Error("at least one replacement is required");
  const source = await openPdf(bytes);
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pageNumbers = Array.from({ length: source.numPages }, (_, index) => index + 1);
  const extracted = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const active = replacements.filter((replacement) => !replacement.page || replacement.page === pageNumber);
    if (!active.length) return { pageNumber, active, items: [] };
    const page = await source.getPage(pageNumber);
    const content = await page.getTextContent();
    return { pageNumber, active, items: content.items };
  });
  let edits = 0;

  for (const { pageNumber, active, items } of extracted) {
    if (!active.length) continue;
    const target = doc.getPages()[pageNumber - 1]!;
    for (const item of items) {
      if (!("str" in item) || !item.str) continue;
      let next = item.str;
      let changed = false;
      for (const replacement of active) {
        const result = replaceText(next, replacement);
        next = result.text;
        changed ||= result.changed;
      }
      if (!changed) continue;
      const transform = item.transform as number[];
      const x = transform[4]!;
      const y = transform[5]!;
      const size = Math.hypot(transform[0]!, transform[1]!);
      const originalWidth = item.width as number;
      const nextWidth = next ? font.widthOfTextAtSize(next, size) : 0;
      target.drawRectangle({
        x: x - 1,
        y: y - size * 0.25,
        width: Math.max(originalWidth, nextWidth) + 2,
        height: size * 1.3,
        color: rgb(1, 1, 1),
      });
      if (next) target.drawText(next, { x, y, size, font, color: rgb(0, 0, 0) });
      edits++;
    }
  }
  return { bytes: await doc.save(), edits };
}

export class MissingLibreOffice extends Error {
  constructor() {
    super(
      "libreoffice not found — install LibreOffice or set PULP_LIBREOFFICE to its `soffice` binary"
    );
    this.name = "MissingLibreOffice";
  }
}

function libreOfficeBinary(): string {
  const candidates = [
    process.env.PULP_LIBREOFFICE,
    "soffice",
    "libreoffice",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/usr/local/bin/soffice",
    "/opt/homebrew/bin/soffice",
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const probe = Bun.spawnSync([candidate, "--version"], { stdout: "pipe", stderr: "pipe" });
      if (probe.success) return candidate;
    } catch {}
  }
  throw new MissingLibreOffice();
}

/**
 * A folder for programs that only work on files, readable by this user alone. It is gone
 * afterwards with all that is in it, also when pulp is stopped halfway.
 */
export async function inPrivateFolder<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "pulp-"));
  const clear = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  process.on("exit", clear);
  try {
    return await work(dir);
  } finally {
    process.off("exit", clear);
    clear();
  }
}

export async function wordToPdf(bytes: Uint8Array, filename = "document.docx"): Promise<Uint8Array> {
  const soffice = libreOfficeBinary();
  return await inPrivateFolder(async (dir) => {
    const safeName = basename(filename, extname(filename)) + ".docx";
    const source = join(dir, safeName);
    await writeFile(source, bytes);
    const child = Bun.spawn(
      [soffice, "--headless", "--convert-to", "pdf", "--outdir", dir, source],
      { stdout: "ignore", stderr: "pipe" }
    );
    const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    if (exitCode !== 0) throw new Error(`libreoffice conversion failed${stderr.trim() ? `: ${stderr.trim()}` : ""}`);
    return new Uint8Array(await readFile(join(dir, basename(safeName, ".docx") + ".pdf")));
  });
}
