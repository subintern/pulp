// Silent headless equivalents for Pulp tools that do not need page rasterization.

import { basename, extname, join } from "node:path";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { PDFDocument } from "pdf-lib";
import init, { add_face, edit_lines, page_lines } from "@/public/pdf-text/pulp_pdf.js";
import { penFor } from "@/lib/letters";
import { loadPdfLib } from "@/lib/pdf";
import { rowsToPdf } from "@/lib/table-pdf";
import { openDoc } from "@/lib/doc";
import { setPdfjs } from "@/lib/pdf";
import { sheetData, tableOf, type Column } from "@/lib/spreadsheet";
import { pageLines } from "@/lib/text";
import { loadHeadlessPdfjs, offStdout, openPdf } from "./pdf-runtime.ts";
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
  // lib/ has its own copy of pdf-lib, and one document cannot hold parts of two
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const font = await penFor(doc, StandardFonts.Helvetica, source.includes("₹"));
  const boldFont = await penFor(doc, StandardFonts.HelveticaBold, mode !== "text" && source.includes("₹"));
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
    const space = font.width(" ", size);
    const lineHeight = size * 1.45;
    let x = margin + indent;
    ensureRoom(lineHeight);
    if (!words.length) {
      y -= lineHeight;
      return;
    }
    for (const word of words) {
      const activeFont = word.bold ? boldFont : font;
      const wordWidth = activeFont.width(word.text, size);
      if (x + wordWidth > margin + maxWidth && x > margin + indent) {
        y -= lineHeight;
        x = margin + indent;
        ensureRoom(lineHeight);
      }
      activeFont.write(page, word.text, { x, y: y - size, size, color: ink });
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
      font.write(page, "•", { x: margin, y: y - 11, size: 11, color: ink });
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
  const file = new File([bytes as BlobPart], "in.pdf", { type: "application/pdf" });
  const pageRows = await offStdout(async () => {
    setPdfjs(loadHeadlessPdfjs());
    const pdf = await openDoc(file);
    const numbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
    return mapPool(numbers, maxParallel, (page) => pageLines(file, page, true));
  });
  let columns: Column[] = [];
  const workbook = XLSX.utils.book_new();
  for (let index = 0; index < pageRows.length; index++) {
    const table = tableOf(pageRows[index]!, columns);
    columns = table.columns;
    const { rows, widths } = sheetData(table);
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    worksheet["!cols"] = widths;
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
  /** pages that show more matches than the text engine can reach, as in a letterhead drawn as one object */
  left: number[];
}

function pattern(replacement: TextReplacement): RegExp {
  const flags = replacement.ignoreCase ? "gi" : "g";
  if (replacement.regex) return new RegExp(replacement.find, flags);
  if (!replacement.find) throw new Error("replacement search text cannot be empty");
  return new RegExp(replacement.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
}

function replaceText(text: string, replacement: TextReplacement): string {
  return text.replace(pattern(replacement), replacement.replace);
}

/** A file of the web tool's text engine: packed into a compiled pulp, else from the repo. */
function enginePart(name: string) {
  const packed = (globalThis as typeof globalThis & { __PULP_TEXT_ENGINE__?: Record<string, string> }).__PULP_TEXT_ENGINE__;
  return Bun.file(packed?.[name] ?? new URL(`../../public/pdf-text/${name}`, import.meta.url));
}

let faces = false;

/** The fonts for letters that the file's own fonts lack, as in engine/worker.js. */
async function loadFaces() {
  for (const family of ["LiberationSans", "LiberationSerif", "LiberationMono", "Carlito", "Caladea"]) {
    for (const style of ["Regular", "Bold", "Italic", "BoldItalic"]) {
      const file = `${family}-${style}.ttf.z`;
      add_face(file, new Uint8Array(await enginePart(`faces/${file}`).arrayBuffer()));
    }
  }
  faces = true;
}

/** The pages where pdf.js reads more matches than the text engine, which skips words drawn as one object. */
async function pagesLeft(bytes: Uint8Array, replacements: TextReplacement[], maxParallel: number): Promise<number[]> {
  const pdf = await openPdf(bytes);
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const left = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const active = replacements.filter((replacement) => !replacement.page || replacement.page === pageNumber).map(pattern);
    if (!active.length) return false;
    const count = (texts: string[]) =>
      active.flatMap((find) => texts.flatMap((text) => [...text.matchAll(find)].filter(([hit]) => hit))).length;
    const shown = count(rowsFromPositionedText(await positionedPageText(pdf, pageNumber)).map(lineText));
    if (!shown) return false;
    const lines = JSON.parse(page_lines(bytes, pageNumber - 1)) as { text: string }[];
    return shown > count(lines.map(({ text }) => text));
  });
  return pageNumbers.filter((_, index) => left[index]);
}

/** Changes the words themselves, so the old ones are gone from those lines. All edits or none. */
export async function editPdfText(
  bytes: Uint8Array,
  replacements: TextReplacement[],
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<EditResult> {
  if (!replacements.length) throw new Error("at least one replacement is required");
  const source = await openPdf(bytes);
  const { OPS } = await loadHeadlessPdfjs();
  await init({ module_or_path: await enginePart("pulp_pdf_bg.wasm").arrayBuffer() });
  const pageNumbers = Array.from({ length: source.numPages }, (_, index) => index + 1);
  const found = await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const active = replacements.filter((replacement) => !replacement.page || replacement.page === pageNumber);
    if (!active.length) return [];
    const lines = JSON.parse(page_lines(bytes, pageNumber - 1)) as { id: number; text: string; blocked: string | null }[];
    const changed = lines.flatMap(({ id, text, blocked }) => {
      const next = active.reduce(replaceText, text);
      if (next === text) return [];
      if (blocked) throw new Error(`can't change "${text.trim()}" on page ${pageNumber}: ${blocked}`);
      return [{ page: pageNumber - 1, index: id, text: next }];
    });
    if (changed.length) {
      const { fnArray, argsArray } = await (await source.getPage(pageNumber)).getOperatorList();
      if (fnArray.some((fn, i) => fn === OPS.setTextRenderingMode && argsArray[i][0] === 3)) {
        throw new Error(`page ${pageNumber} has invisible words behind a picture, so new words would not show`);
      }
    }
    return changed;
  });
  const edits = found.flat();
  if (!edits.length) return { bytes, edits: 0, left: await pagesLeft(bytes, replacements, maxParallel) };

  const list = JSON.stringify(edits);
  const make = () => edit_lines(bytes, list).take();
  let made: Uint8Array | undefined;
  try {
    made = make();
  } catch (error) {
    if (faces || !/font/.test((error as Error).message)) throw refusal(error);
  }
  if (!made) {
    await loadFaces();
    try {
      made = make();
    } catch (error) {
      throw refusal(error);
    }
  }
  return { bytes: made, edits: edits.length, left: await pagesLeft(made, replacements, maxParallel) };
}

/** The engine wraps its reason and the page in JSON. */
function refusal(error: unknown): Error {
  const { message } = error as Error;
  try {
    const { page, why } = JSON.parse(message) as { page: number; why: string };
    return new Error(`can't change the text on page ${page + 1}: ${why.replace(/^invalid_argument: /, "")}`);
  } catch {
    return new Error(`can't change the text of this PDF: ${message}`);
  }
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
