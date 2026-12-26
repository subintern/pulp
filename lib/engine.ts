// Calls into the PDF worker (engine.worker.ts), plus the Ghostscript worker for
// making files smaller. Every call takes a signal; aborting ends the worker.

import { loadPdfjs } from "@/lib/pdf";
import { workerClient } from "@/lib/worker-client";
import type { Leaks } from "@/lib/leaks";
import { runCompress, TARGET_LADDER, type CompressRung, type OpParams, type WorkflowStep, OPS } from "@/lib/ops";

export interface Jobs {
  op: { in: { bytes: Uint8Array; opId: string; params: OpParams }; out: Uint8Array };
  rebuild: { in: { sources: Uint8Array[]; pages: { src: number; page: number; turn: number }[] }; out: Uint8Array };
  split: { in: { bytes: Uint8Array; parts: { name: string; pages: number[] }[] }; out: { name: string; bytes: Uint8Array }[] };
  zip: { in: { files: { name: string; bytes: Uint8Array }[] }; out: Uint8Array };
  encrypt: { in: { bytes: Uint8Array; open: string; owner: string }; out: Uint8Array };
  repair: { in: { bytes: Uint8Array }; out: { bytes: Uint8Array; pages: number } };
  metadata: { in: { bytes: Uint8Array }; out: [string, string][] };
  hasEmbeddedFiles: { in: { bytes: Uint8Array }; out: boolean };
  /** where a saved file still holds the words; `seen` is the text Find reads on each page */
  leaks: { in: { bytes: Uint8Array; words: string[]; seen: string[] }; out: Leaks };
  photos: { in: { files: File[]; scan?: { gray: boolean; brightness: number; contrast: number } }; out: Uint8Array };
  assemble: { in: { pages: { jpeg: Uint8Array; width: number; height: number }[] }; out: Uint8Array };
  retype: { in: { bytes: Uint8Array; edits: { page: number; x: number; y: number; size: number; width: number; text: string; font: "sans" | "serif" | "mono" }[] }; out: Uint8Array };
  /** a transparent picture at spots given as fractions of the page as shown: x, y are its middle */
  place: { in: { bytes: Uint8Array; png: Uint8Array; spots: { page: number; x: number; y: number; w: number; h: number }[] }; out: Uint8Array };
  table: { in: { rows: string[][] }; out: Uint8Array };
  write: { in: { text: string; markdown: boolean; dark: boolean }; out: Uint8Array };
}

export interface JobContext {
  signal: AbortSignal;
  /** what is happening now, and how far along it is (0..1) when that is known */
  progress: (label: string, done?: number) => void;
}

/** Calls into the PDF worker; `warmEngine` starts it while the visitor is still reading. */
export const { call: engine, warm: warmEngine } = workerClient<Jobs>(() => new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" }));

export const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

// --- making files smaller ------------------------------------------------------

const GS_SIZE = 13_987_253;
let gsReady: Promise<void> | null = null;
let gsHeard: ((done: number) => void) | undefined;

/** Fetch Ghostscript once, with progress, so the first run is not a silent wait (and works offline later). */
export function primeCompressor(onProgress?: (done: number) => void): Promise<void> {
  if (onProgress) gsHeard = onProgress; // the download may have begun before anyone was watching
  gsReady ??= (async () => {
    void fetch("/background-worker.js");
    void fetch("/gs-worker.js");
    const res = await fetch("/gs-worker.wasm");
    if (!res.ok || !res.body) throw new Error("Failed to load the compressor");
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      gsHeard?.(Math.min(0.99, got / GS_SIZE));
    }
  })();
  gsReady.catch(() => (gsReady = null));
  return gsReady;
}

async function shrinkOnce(bytes: Uint8Array, rung: CompressRung, ctx: JobContext, label: string) {
  ctx.progress(label);
  return runCompress(bytes, rung, {
    signal: ctx.signal,
    onPage: (page, total) => ctx.progress(total > 1 ? `${label}, page ${page} of ${total}` : label, total > 1 ? (page - 1) / total : undefined),
  });
}

/** How many pages a PDF has, and whether it is free of properties such as author, app and dates. */
async function look(bytes: Uint8Array): Promise<{ pages: number; bare: boolean }> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise; // a copy: pdf.js empties what it is given
  try {
    const { info, metadata } = await doc.getMetadata();
    const said = info as Record<string, unknown>;
    return { pages: doc.numPages, bare: !metadata && !["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate", "Custom"].some((key) => said[key]) };
  } finally {
    void doc.destroy();
  }
}

/** Ghostscript can lose pages without an error, so the smaller copy is opened again before anyone gets it. */
async function checked(bytes: Uint8Array, out: Uint8Array, ctx: JobContext): Promise<Uint8Array> {
  if (out.length >= bytes.length) return bytes;
  const before = await look(bytes);
  ctx.signal.throwIfAborted();
  if ((await look(out)).pages !== before.pages) throw new Error("invalid PDF");
  ctx.signal.throwIfAborted();
  // it writes its name and the time into every file: take that out where there was nothing before
  return before.bare ? engine("op", { bytes: out, opId: "stripMetadata", params: {} }, ctx.signal) : out;
}

export async function shrink(bytes: Uint8Array, rung: CompressRung, ctx: JobContext): Promise<Uint8Array> {
  ctx.progress("Getting ready, first time only", 0);
  await primeCompressor((p) => ctx.progress("Getting ready, first time only", p));
  ctx.signal.throwIfAborted();
  return checked(bytes, await shrinkOnce(bytes, rung, ctx, "Making it smaller"), ctx);
}

/** Try stronger settings until the file fits. Returns the smallest one found. */
export async function shrinkTo(bytes: Uint8Array, target: number, ctx: JobContext): Promise<Uint8Array> {
  if (bytes.length <= target) return bytes;
  ctx.progress("Getting ready, first time only", 0);
  await primeCompressor((p) => ctx.progress("Getting ready, first time only", p));
  let best = bytes;
  for (let i = 0; i < TARGET_LADDER.length; i++) {
    ctx.signal.throwIfAborted();
    const out = await shrinkOnce(bytes, TARGET_LADDER[i], ctx, `Try ${i + 1} of ${TARGET_LADDER.length}`);
    if (out.length < best.length) best = out;
    if (best.length <= target) break;
  }
  return checked(bytes, best, ctx);
}

/** Run a list of steps, feeding each result into the next. `onIdle`: a shrink that made nothing smaller. */
export async function runSteps(bytes: Uint8Array, steps: WorkflowStep[], ctx: JobContext, onStep: (i: number) => void, onIdle: () => void): Promise<Uint8Array> {
  let current = bytes;
  for (let i = 0; i < steps.length; i++) {
    const { opId, params } = steps[i];
    onStep(i);
    if (opId === "compress") {
      const { COMPRESS_PRESETS } = await import("@/lib/ops");
      const level = String(params?.level ?? OPS.compress.defaults.level);
      const out = await shrink(current, COMPRESS_PRESETS[level] ?? COMPRESS_PRESETS.medium, ctx);
      if (out.length < current.length) current = out;
      else onIdle();
    } else {
      ctx.progress(`Step ${i + 1} of ${steps.length}`, i / steps.length);
      current = await engine("op", { bytes: current, opId, params: params ?? {} }, ctx.signal);
    }
  }
  return current;
}
