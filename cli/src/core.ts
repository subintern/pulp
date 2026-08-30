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

import { COMPRESS_PRESETS, OPS, TARGET_LADDER, type CompressRung, type OpParams } from "@/lib/ops";
import { parseRanges } from "@/lib/pdf";
import { encryptPdf } from "@/lib/encrypt";
import { rowsToPdf } from "@/lib/table-pdf";
import { PATTERNS, type Finding, type Severity } from "@/lib/scanner";
import { DEFAULT_MAX_PARALLEL, mapPool } from "./concurrency.ts";

// --- pdf plumbing -----------------------------------------------------------

async function pdfLib() {
  return await import("pdf-lib");
}

/**
 * pdfjs's default build expects a browser worker; the legacy build runs
 * in-process, which is all we need since we only read text (no rasterizing,
 * so no canvas dependency).
 *
 * The static worker import is load-bearing for `bun build --compile`: without
 * it, pdfjs falls back to `await import("./pdf.worker.mjs")` at runtime, which
 * doesn't exist inside the single-file bundle ("Setting up fake worker
 * failed"). Importing it eagerly both bundles the module and populates
 * `globalThis.pdfjsWorker`, which is the fake-worker path pdfjs checks first.
 */
async function pdfjs() {
  return await offStdout(async () => {
    const [lib] = await Promise.all([
      import("pdfjs-dist/legacy/build/pdf.mjs"),
      import("pdfjs-dist/legacy/build/pdf.worker.mjs"),
    ]);
    return lib;
  });
}

async function openDoc(bytes: Uint8Array) {
  const lib = await pdfjs();
  return await offStdout(() =>
    lib.getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: true,
      isEvalSupported: false,
      verbosity: 0,
    }).promise
  );
}

/**
 * pdfjs writes its missing-canvas warnings ("Cannot polyfill DOMMatrix" — we
 * never rasterize, so they're noise) straight to console.log, i.e. stdout, and
 * `verbosity: 0` doesn't gate them because they fire at module load. That would
 * corrupt `pulp scan --json | jq`. Divert its chatter to stderr for the
 * duration of the call so stdout carries only our own output.
 */
async function offStdout<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = console.error;
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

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
    const probe = Bun.spawnSync([candidate, "--version"], { stdout: "pipe", stderr: "pipe" });
    if (probe.success) return candidate;
  }
  throw new MissingGhostscript();
}

/** Run one ladder rung through the gs binary. Raw — no size guard. */
async function runRung(bytes: Uint8Array, rung: CompressRung): Promise<Uint8Array> {
  const gs = await gsBinary();
  const dir = `${process.env.TMPDIR ?? "/tmp"}/pulp-${crypto.randomUUID()}`;
  const src = `${dir}.pdf`;
  const dst = `${dir}-out.pdf`;
  await Bun.write(src, bytes);
  try {
    const proc = Bun.spawnSync(
      [
        gs, "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.4",
        `-dPDFSETTINGS=${rung.quality}`,
        "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dSAFER",
        "-dDownsampleColorImages=true", `-dColorImageResolution=${rung.dpi}`,
        "-dDownsampleGrayImages=true", `-dGrayImageResolution=${rung.dpi}`,
        "-dDownsampleMonoImages=true", "-dMonoImageResolution=300",
        "-dAutoFilterColorImages=false", "-sColorImageFilter=DCTEncode",
        `-dJPEGQ=${rung.jpeg}`,
        "-dCompressFonts=true", "-dSubsetFonts=true",
        `-sOutputFile=${dst}`, src,
      ],
      { stdout: "pipe", stderr: "pipe" }
    );
    if (!proc.success) throw new Error(`ghostscript failed: ${new TextDecoder().decode(proc.stderr).trim()}`);
    return new Uint8Array(await Bun.file(dst).arrayBuffer());
  } finally {
    await Promise.all([rm(src), rm(dst)]);
  }
}

/**
 * Same three levels the web app offers, expressed as gs flags instead of the
 * WASM worker's config object. Never returns a file bigger than it was handed —
 * matching the web app's guard.
 */
export async function compress(bytes: Uint8Array, level = "medium"): Promise<Uint8Array> {
  const rung = COMPRESS_PRESETS[level] ?? COMPRESS_PRESETS.medium!;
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

async function rm(path: string) {
  try {
    const { unlink } = await import("node:fs/promises");
    await unlink(path);
  } catch {}
}

// --- multi-file / page-level operations -------------------------------------

export async function merge(
  files: Uint8Array[],
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<Uint8Array> {
  const { PDFDocument } = await pdfLib();
  const sources = await mapPool(files, maxParallel, (bytes) =>
    PDFDocument.load(bytes, { ignoreEncryption: true })
  );
  const out = await PDFDocument.create();
  for (const src of sources) {
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const page of copied) out.addPage(page);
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
  const { PDFDocument } = await pdfLib();
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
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

  return await mapPool(pairs, maxParallel, async ([start, end]) => {
    // Each job owns both documents, so no PDFDocument is mutated concurrently.
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const indices = Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
    const copied = await out.copyPages(src, indices);
    for (const page of copied) out.addPage(page);
    return { label: start === end ? `${start}` : `${start}-${end}`, bytes: await out.save() };
  });
}

/**
 * Keep / drop / reorder pages. `select` is a range expression; with `drop` it
 * means "remove these", otherwise "keep exactly these, in this order" — so
 * `pages --select "3,1,2"` is also how you reorder.
 */
export async function pages(bytes: Uint8Array, select: string, drop = false): Promise<Uint8Array> {
  const { PDFDocument } = await pdfLib();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
  const copied = await out.copyPages(src, wanted);
  for (const page of copied) out.addPage(page);
  return out.save();
}

// --- read-only inspection ---------------------------------------------------

export interface PageText {
  page: number;
  text: string;
  invisible: number;
}

export async function extractText(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<PageText[]> {
  const doc = await openDoc(bytes);
  const pageNumbers = Array.from({ length: doc.numPages }, (_, index) => index + 1);
  return await mapPool(pageNumbers, maxParallel, async (pageNumber) => {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    let text = "";
    let invisible = 0;
    for (const item of content.items) {
      if (!("str" in item) || !item.str) continue;
      // near-zero glyph height = a hidden text layer (same heuristic as lib/scanner.ts)
      const h = Math.abs(item.transform[3]) || Math.abs(item.transform[0]) || 0;
      if (h < 0.5 && item.str.trim().length > 2) invisible++;
      text += item.str + " ";
    }
    return { page: pageNumber, text, invisible };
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
  const { PDFDocument } = await pdfLib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });

  let metadata: Record<string, string> = {};
  let hasText = false;
  try {
    const js = await openDoc(bytes);
    const { info } = await js.getMetadata();
    metadata = Object.fromEntries(
      Object.entries(info as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v)
    ) as Record<string, string>;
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

function round(n: number) {
  return Math.round(n * 100) / 100;
}

// --- privacy scan -----------------------------------------------------------

const METADATA_FIELDS = ["Author", "Creator", "Producer", "Keywords", "Subject", "Title", "ModDate", "CreationDate"] as const;

export interface ScanResult {
  findings: Finding[];
  metadata: Record<string, string>;
  pageCount: number;
}

/**
 * The web app's PII scan (lib/scanner.ts), re-driven over headless text
 * extraction. The ruleset itself — Aadhaar/PAN/GST/IFSC, Luhn-checked cards,
 * context-gated account numbers — is imported, not copied, so the two surfaces
 * can never drift.
 */
export async function scan(
  bytes: Uint8Array,
  maxParallel = DEFAULT_MAX_PARALLEL
): Promise<ScanResult> {
  const findings: Finding[] = [];
  const info = await inspect(bytes);

  for (const field of METADATA_FIELDS) {
    const value = info.metadata[field];
    if (!value) continue;
    findings.push({
      id: `meta_${field}`,
      type: "METADATA",
      label: `Metadata · ${field}`,
      severity: field === "Author" ? "HIGH" : "MEDIUM",
      value,
      context: `Document metadata "${field}" = "${value}"`,
      page: null,
      occurrences: 1,
    });
  }

  const pageTexts = await extractText(bytes, maxParallel);
  for (const p of pageTexts) {
    if (p.invisible > 3) {
      findings.push({
        id: `invis_p${p.page}`,
        type: "INVISIBLE_TEXT",
        label: "Invisible Text Layer",
        severity: "HIGH",
        value: `~${p.invisible} hidden chars`,
        context: `Page ${p.page}: ${p.invisible} invisible/near-invisible text items detected.`,
        page: p.page,
        occurrences: 1,
      });
    }
  }

  const fullText = pageTexts.map((p) => p.text).join("\n");
  const seen = new Set<string>();
  for (const [type, pattern] of Object.entries(PATTERNS)) {
    const re = new RegExp(pattern.regex.source, pattern.regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(fullText)) !== null) {
      const value = m[0].trim();
      const ctx = excerpt(fullText, m.index, m[0].length);
      if (!pattern.validate(value, ctx)) continue;
      const key = `${type}::${value.replace(/[\s-]/g, "").toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let page: number | null = null;
      let cursor = 0;
      for (const p of pageTexts) {
        cursor += p.text.length + 1;
        if (m.index < cursor) {
          page = p.page;
          break;
        }
      }
      findings.push({
        id: `${type}_${findings.length}`,
        type,
        label: pattern.label,
        severity: pattern.severity,
        value,
        context: ctx,
        page,
        occurrences: 1,
      });
    }
  }

  const order: Severity[] = ["CRITICAL", "HIGH", "MEDIUM"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { findings, metadata: info.metadata, pageCount: info.pages };
}

function excerpt(text: string, index: number, length: number, pad = 40): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  const slice = text.slice(start, end).replace(/\n+/g, " ").replace(/\s+/g, " ");
  return (start > 0 ? "…" : "") + slice + (end < text.length ? "…" : "");
}

// --- password ---------------------------------------------------------------

export async function encrypt(bytes: Uint8Array, password: string, ownerPassword?: string): Promise<Uint8Array> {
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
