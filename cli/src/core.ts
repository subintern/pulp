// pulp's PDF engine, headless.
//
// This is the silent action layer: every function takes bytes and returns
// data. Nothing here prints, exits, or touches the filesystem — that's cli.ts's
// job. Keeping the split means the same core can back a different frontend
// later without forking logic.
//
// Most ops are imported straight from the web app's `lib/` (they were already
// written as bytes-in → bytes-out, no React, no DOM). The two exceptions are
// handled below: `compress` swaps the browser's Ghostscript-WASM worker for the
// system `gs` binary, and text extraction uses pdfjs's legacy build, which runs
// without a canvas.

import { join } from "node:path";
import { COMPRESS_PRESETS, OPS, TARGET_LADDER, type CompressRung, type OpParams } from "@/lib/ops";
import { loadPdfLib, parseRanges } from "@/lib/pdf";
import { encryptPdf } from "@/lib/encrypt";
import { rowsToPdf } from "@/lib/table-pdf";
import { pagesFrom } from "@/lib/take-pages";
import { check, heldTexts, hiddenInfo, TINY, type Finding, type ScanPage } from "@/lib/scanner";
import { openPdf } from "./pdf-runtime.ts";
import { DEFAULT_MAX_PARALLEL, mapPool } from "./concurrency.ts";
import { inPrivateFolder } from "./document-ops.ts";

export {
  comparePdfs,
  createPdf,
  editPdfText,
  excelToPdf,
  fingerprint,
  pdfToExcel,
  pdfToWord,
  repairPdf,
  wordToPdf,
  MissingLibreOffice,
  type CreateOptions,
  type EditResult,
  type Fingerprint,
  type PageDiff,
  type TextReplacement,
} from "./document-ops.ts";

export {
  imagesToPdf,
  invertPdf,
  ocrPdf,
  pdfToImages,
  redactPdf,
  scanImagesToPdf,
  unlockPdf,
  MissingTesseract,
  type ImageInput,
  type OcrPage,
  type RedactOptions,
  type RedactResult,
  type RedactionBox,
  type RenderedImage,
  type ScanPreset,
} from "./raster-ops.ts";

// --- ops registry -----------------------------------------------------------

/**
 * The web app's ops, minus the one that can't cross the runtime boundary.
 * `compress` there drives gs-worker.wasm through a Web Worker; here the same
 * Ghostscript runs as a subprocess, so it's redefined in `compress()` below.
 */
export const OP_IDS = Object.keys(OPS);

export function opInfo(id: string) {
  return OPS[id];
}

export async function runOp(id: string, bytes: Uint8Array, params: OpParams = {}): Promise<Uint8Array> {
  if (id === "compress") return compress(bytes, String(params.level ?? "medium"));
  const op = OPS[id];
  if (!op) throw new Error(`unknown op "${id}" (have: ${OP_IDS.join(", ")})`);
  return await op.run(bytes, { ...op.defaults, ...params });
}

export interface WorkflowStep {
  op: string;
  params?: OpParams;
}

/** Chain ops, feeding each one's output into the next. */
export async function runWorkflow(
  bytes: Uint8Array,
  steps: WorkflowStep[],
  onStep?: (i: number, op: string) => void
): Promise<Uint8Array> {
  let current = bytes;
  for (let i = 0; i < steps.length; i++) {
    onStep?.(i, steps[i]!.op);
    current = await runOp(steps[i]!.op, current, steps[i]!.params ?? {});
  }
  return current;
}

// --- compress (system ghostscript) ------------------------------------------

export class MissingGhostscript extends Error {
  constructor() {
    super("ghostscript not found — install it (`brew install ghostscript`) to use compress");
    this.name = "MissingGhostscript";
  }
}

async function gsBinary(): Promise<string> {
  for (const candidate of [process.env.PULP_GS, "gs", "/opt/homebrew/bin/gs", "/usr/local/bin/gs"]) {
    if (!candidate) continue;
    try {
      const probe = Bun.spawnSync([candidate, "--version"], { stdout: "pipe", stderr: "pipe" });
      if (probe.success) return candidate;
    } catch {}
  }
  throw new MissingGhostscript();
}

/** Run one ladder rung through the gs binary. Raw — no size guard. */
async function runRung(bytes: Uint8Array, rung: CompressRung): Promise<Uint8Array> {
  // as in public/background-worker.js: pdfwrite ignores -dJPEGQ, and copies a scan's JPEGs through
  // unless it is told to make them new
  const scale = rung.jpeg < 50 ? 5000 / rung.jpeg : 200 - 2 * rung.jpeg;
  const jpeg = `<< /QFactor ${(scale / 100).toFixed(2)} /Blend 1 /HSamples [2 1 1 2] /VSamples [2 1 1 2] >>`;
  const gs = await gsBinary();
  return await inPrivateFolder(async (dir) => {
    const src = join(dir, "in.pdf");
    const dst = join(dir, "out.pdf");
    await Bun.write(src, bytes);
    const child = Bun.spawn(
      [
        gs, "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.4",
        `-dPDFSETTINGS=${rung.quality}`,
        "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dSAFER",
        "-dDownsampleColorImages=true", `-dColorImageResolution=${rung.dpi}`,
        "-dDownsampleGrayImages=true", `-dGrayImageResolution=${rung.dpi}`,
        "-dDownsampleMonoImages=true", "-dMonoImageResolution=300",
        "-dColorImageDownsampleThreshold=1.0", "-dGrayImageDownsampleThreshold=1.0",
        "-dAutoFilterColorImages=false", "-dColorImageFilter=/DCTEncode",
        "-dAutoFilterGrayImages=false", "-dGrayImageFilter=/DCTEncode",
        "-dPassThroughJPEGImages=false",
        "-dCompressFonts=true", "-dSubsetFonts=true",
        `-sOutputFile=${dst}`,
        "-c", `<< /ColorImageDict ${jpeg} /GrayImageDict ${jpeg} >> setdistillerparams`,
        "-f", src,
      ],
      // its own scratch files hold parts of the document too
      { stdout: "ignore", stderr: "pipe", env: { ...process.env, TMPDIR: dir } }
    );
    const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    if (exitCode !== 0) throw new Error(`ghostscript failed: ${stderr.trim()}`);
    return new Uint8Array(await Bun.file(dst).arrayBuffer());
  });
}

/**
 * Same three levels the web app offers, expressed as gs flags instead of the
 * WASM worker's config object. Never returns a file bigger than it was handed —
 * matching the web app's guard.
 */
export async function compress(bytes: Uint8Array, level = "medium"): Promise<Uint8Array> {
  const rung = COMPRESS_PRESETS[level];
  if (!rung) throw new Error(`there is no level "${level}" (have: ${Object.keys(COMPRESS_PRESETS).join(", ")})`);
  const out = await runRung(bytes, rung);
  return out.byteLength < bytes.byteLength ? out : bytes;
}

export interface TargetResult {
  bytes: Uint8Array;
  /** did we get under the target? false = this is the best the ladder could do */
  reached: boolean;
  attempts: number;
}

/**
 * Compress toward a byte ceiling by walking TARGET_LADDER (shared with the web
 * app) and stopping at the first rung that fits. If no rung fits, returns the
 * smallest result with `reached: false` — best-effort, never a hard failure,
 * matching how the web tool behaves.
 */
export async function compressToTarget(
  bytes: Uint8Array,
  targetBytes: number,
  onAttempt?: (i: number, total: number, size: number | null) => void
): Promise<TargetResult> {
  let best: Uint8Array | null = null;

  for (let i = 0; i < TARGET_LADDER.length; i++) {
    onAttempt?.(i + 1, TARGET_LADDER.length, null);
    const out = await runRung(bytes, TARGET_LADDER[i]!);
    if (!best || out.byteLength < best.byteLength) best = out;
    onAttempt?.(i + 1, TARGET_LADDER.length, out.byteLength);
    if (out.byteLength <= targetBytes) {
      return { bytes: out, reached: true, attempts: i + 1 };
    }
  }

  // nothing fit — hand back the smallest we produced, but never something
  // bigger than the original
  const smallest = best && best.byteLength < bytes.byteLength ? best : bytes;
  return {
    bytes: smallest,
    reached: smallest.byteLength <= targetBytes,
    attempts: TARGET_LADDER.length,
  };
}

/** "5MB" · "800kb" · "5" (bare number = MB) → bytes */
export function parseSize(input: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(k|kb|m|mb|b)?\s*$/i.exec(input);
  if (!m) throw new Error(`can't read "${input}" as a size — try 5MB, 800KB, or 2.5`);
  const n = Number(m[1]);
  switch ((m[2] ?? "mb").toLowerCase()) {
    case "b": return Math.round(n);
    case "k":
    case "kb": return Math.round(n * 1024);
    default: return Math.round(n * 1024 * 1024);
  }
}

// --- multi-file / page-level operations -------------------------------------

export async function merge(
  files: Uint8Array[],
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const { PDFDocument } = await loadPdfLib();
  const sources = await mapPool(files, maxParallel, (bytes) =>
    PDFDocument.load(bytes)
  );
  const out = await PDFDocument.create();
  for (const src of sources) {
    for (const page of pagesFrom(src)(out, src.getPageIndices())) out.addPage(page);
  }
  return out.save();
}

export interface SplitPart {
  label: string;
  bytes: Uint8Array;
}

/**
 * "1-3, 7, 9-12" → one PDF per range. With no ranges, splits into single pages.
 */
export async function split(
  bytes: Uint8Array,
  ranges: string,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<SplitPart[]> {
  const { PDFDocument } = await loadPdfLib();
  const source = await PDFDocument.load(bytes);
  const count = source.getPageCount();

  let pairs: [number, number][];
  if (ranges.trim()) {
    const parsed = parseRanges(ranges, count);
    if (parsed.errors.length) throw new Error(parsed.errors.join("; "));
    if (!parsed.valid.length) throw new Error("no valid ranges");
    pairs = parsed.valid;
  } else {
    pairs = Array.from({ length: count }, (_, i) => [i + 1, i + 1] as [number, number]);
  }

  const take = pagesFrom(source);
  const seen = new Set<string>();
  return await mapPool(pairs, maxParallel, async ([start, end], index) => {
    const range = start === end ? `${start}` : `${start}-${end}`;
    const label = seen.has(range) ? `${range}-part-${index + 1}` : range;
    seen.add(range);
    const out = await PDFDocument.create();
    const indices = Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
    for (const page of take(out, indices)) out.addPage(page);
    return { label, bytes: await out.save() };
  });
}

/**
 * Keep / drop / reorder pages. `select` is a range expression; with `drop` it
 * means "remove these", otherwise "keep exactly these, in this order" — so
 * `pages --select "3,1,2"` is also how you reorder.
 */
export async function pages(bytes: Uint8Array, select: string, drop = false): Promise<Uint8Array> {
  const { PDFDocument, PDFPage } = await loadPdfLib();
  const src = await PDFDocument.load(bytes);
  const count = src.getPageCount();
  const parsed = parseRanges(select, count);
  if (parsed.errors.length) throw new Error(parsed.errors.join("; "));
  if (!parsed.valid.length) throw new Error("no pages selected");

  const listed: number[] = [];
  for (const [start, end] of parsed.valid) {
    for (let p = start; p <= end; p++) listed.push(p - 1);
  }

  const wanted = drop
    ? src.getPageIndices().filter((i) => !listed.includes(i))
    : listed;
  if (!wanted.length) throw new Error("that would leave zero pages");

  const out = await PDFDocument.create();
  const used = new Set<unknown>();
  for (const page of pagesFrom(src)(out, wanted)) {
    // a page chosen twice needs a number of its own, or readers stop at it
    out.addPage(used.has(page.ref) ? PDFPage.of(page.node, out.context.register(page.node), out) : page);
    used.add(page.ref);
  }
  return out.save();
}

// --- read-only inspection ---------------------------------------------------

export type PageText = ScanPage;

export async function extractText(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<PageText[]> {
  const doc = await openPdf(bytes);
  const pageNumbers = Array.from({ length: doc.numPages }, (_, index) => index + 1);
  return await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    let text = "";
    let tiny = 0;
    for (const item of content.items) {
      if (!("str" in item) || !item.str) continue;
      if (Math.hypot(item.transform[2], item.transform[3]) < TINY) tiny += item.str.trim().length;
      text += item.str + " ";
    }
    return { page: pageNumber, text: text.replace(/\s+/g, " ").trim(), held: heldTexts(await page.getAnnotations()), tiny };
  });
}

export interface Inspection {
  pages: number;
  bytes: number;
  encrypted: boolean;
  metadata: Record<string, string>;
  pageSizes: { page: number; width: number; height: number; rotation: number }[];
  hasText: boolean;
  hasForm: boolean;
}

export async function inspect(bytes: Uint8Array): Promise<Inspection> {
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });

  let metadata: Record<string, string> = {};
  let hasText = false;
  try {
    const js = await openPdf(bytes);
    metadata = await hiddenInfo(await js.getMetadata());
    const first = await js.getPage(1);
    hasText = (await first.getTextContent()).items.length > 0;
  } catch {
    // an encrypted or damaged file still yields a page count from pdf-lib
  }

  let hasForm = false;
  try {
    hasForm = doc.getForm().getFields().length > 0;
  } catch {}

  return {
    pages: doc.getPageCount(),
    bytes: bytes.byteLength,
    encrypted: doc.isEncrypted,
    metadata,
    pageSizes: doc.getPages().map((p, i) => {
      const { width, height } = p.getSize();
      return { page: i + 1, width: round(width), height: round(height), rotation: p.getRotation().angle };
    }),
    hasText,
    hasForm,
  };
}

/** Needs a password to open, or is protected against changes. */
export async function isLocked(bytes: Uint8Array): Promise<boolean> {
  // a locked file names its lock in plain bytes, so the others need not be opened
  if (!Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("/Encrypt")) return false;
  try {
    return (await (await openPdf(bytes)).getPermissions()) !== null;
  } catch (e) {
    return (e as Error).name === "PasswordException";
  }
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

// --- privacy scan -----------------------------------------------------------

export interface ScanResult {
  findings: Finding[];
  /** pages with next to no text, so nothing was checked there */
  unread: number[];
  metadata: Record<string, string>;
  pageCount: number;
}

/**
 * The web app's PII scan (lib/scanner.ts), re-driven over headless text
 * extraction. What counts as a finding is decided there, so the two surfaces
 * can never drift.
 */
export async function scan(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<ScanResult> {
  const info = await inspect(bytes);
  const pages = await extractText(bytes, maxParallel);
  return { ...check(pages, info.metadata), metadata: info.metadata, pageCount: info.pages };
}

// --- password ---------------------------------------------------------------

export async function encrypt(bytes: Uint8Array, password: string, ownerPassword?: string): Promise<Uint8Array> {
  // other letters are stored in a way that no reader opens
  if ([password, ownerPassword ?? password].some((p) => !p || p.length > 32 || /[^ -~]/.test(p))) {
    throw new Error("use 1 to 32 English letters, digits, spaces or keyboard symbols per password");
  }
  return await encryptPdf(bytes, password, ownerPassword ?? null);
}

// --- csv → pdf --------------------------------------------------------------

export async function csvToPdf(csv: string): Promise<Uint8Array> {
  return await rowsToPdf(parseCsv(csv));
}

/** Minimal RFC-4180 parse: quoted fields, doubled quotes, embedded newlines. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}
