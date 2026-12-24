// Calls into the PDF worker (engine.worker.ts), plus the Ghostscript worker for
// making files smaller. Every call takes a signal; aborting ends the worker.

import { runCompress, TARGET_LADDER, type CompressRung, type OpParams, type WorkflowStep, OPS } from "@/lib/ops";

export interface Jobs {
  op: { in: { bytes: Uint8Array; opId: string; params: OpParams }; out: Uint8Array };
  rebuild: { in: { sources: Uint8Array[]; pages: { src: number; page: number; turn: number }[] }; out: Uint8Array };
  split: { in: { bytes: Uint8Array; parts: { name: string; pages: number[] }[] }; out: { name: string; bytes: Uint8Array }[] };
  zip: { in: { files: { name: string; bytes: Uint8Array }[] }; out: Uint8Array };
  encrypt: { in: { bytes: Uint8Array; open: string; owner: string }; out: Uint8Array };
  repair: { in: { bytes: Uint8Array }; out: { bytes: Uint8Array; pages: number } };
  metadata: { in: { bytes: Uint8Array }; out: [string, string][] };
  photos: { in: { files: File[]; scan?: { gray: boolean; brightness: number; contrast: number } }; out: Uint8Array };
  assemble: { in: { source?: Uint8Array; pages: ({ copy: number } | { jpeg: Uint8Array; width: number; height: number })[] }; out: Uint8Array };
  retype: { in: { bytes: Uint8Array; edits: { page: number; x: number; y: number; size: number; width: number; text: string; font: "sans" | "serif" | "mono" }[] }; out: Uint8Array };
  table: { in: { rows: string[][] }; out: Uint8Array };
  write: { in: { text: string; markdown: boolean; dark: boolean }; out: Uint8Array };
}

export interface JobContext {
  signal: AbortSignal;
  /** what is happening now, and how far along it is (0..1) when that is known */
  progress: (label: string, done?: number) => void;
}

const stopped = () => new DOMException("Stopped", "AbortError");

let worker: Worker | null = null;
let nextId = 1;

export function engine<K extends keyof Jobs>(
  job: K,
  args: Jobs[K]["in"],
  signal?: AbortSignal,
  onStep?: (done: number, total: number) => void
): Promise<Jobs[K]["out"]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    worker ??= new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    const w = worker;
    const id = nextId++;
    const finish = () => {
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const kill = () => {
      w.terminate();
      if (worker === w) worker = null;
    };
    const onAbort = () => {
      finish();
      kill();
      reject(stopped());
    };
    const onError = (e: ErrorEvent) => {
      finish();
      kill();
      reject(new Error(e.message || "The PDF worker stopped."));
    };
    const onMessage = ({ data }: MessageEvent) => {
      if (data.id !== id) return;
      if (data.total) return onStep?.(data.done, data.total);
      finish();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort);
    w.postMessage({ id, job, args });
  });
}

export const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

// --- making files smaller ------------------------------------------------------

const GS_SIZE = 16_300_000;
let gsReady: Promise<void> | null = null;

/** Fetch Ghostscript once, with progress, so the first run is not a silent wait. */
export function primeCompressor(onProgress?: (done: number) => void): Promise<void> {
  gsReady ??= (async () => {
    const res = await fetch("/gs-worker.wasm");
    if (!res.ok || !res.body) throw new Error("Failed to load the compressor");
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      onProgress?.(Math.min(0.99, got / GS_SIZE));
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

export async function shrink(bytes: Uint8Array, rung: CompressRung, ctx: JobContext): Promise<Uint8Array> {
  ctx.progress("Getting ready, first time only", 0);
  await primeCompressor((p) => ctx.progress("Getting ready, first time only", p));
  ctx.signal.throwIfAborted();
  return shrinkOnce(bytes, rung, ctx, "Making it smaller");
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
  return best;
}

/** Run a list of steps, feeding each result into the next. */
export async function runSteps(bytes: Uint8Array, steps: WorkflowStep[], ctx: JobContext, onStep: (i: number) => void): Promise<Uint8Array> {
  let current = bytes;
  for (let i = 0; i < steps.length; i++) {
    const { opId, params } = steps[i];
    onStep(i);
    if (opId === "compress") {
      const { COMPRESS_PRESETS } = await import("@/lib/ops");
      const level = String(params?.level ?? OPS.compress.defaults.level);
      const out = await shrink(current, COMPRESS_PRESETS[level] ?? COMPRESS_PRESETS.medium, ctx);
      if (out.length < current.length) current = out;
    } else {
      ctx.progress(`Step ${i + 1} of ${steps.length}`, i / steps.length);
      current = await engine("op", { bytes: current, opId, params: params ?? {} }, ctx.signal);
    }
  }
  return current;
}

/** An error already written for the visitor. */
export class Say extends Error {}

/** Say what went wrong and what to do, in words a visitor can act on. */
export function explain(e: unknown): string {
  if (e instanceof Say) return e.message;
  const m = (e as Error)?.message ?? String(e);
  if (/encrypted|password/i.test(m)) return "This PDF is locked. Remove its password first, then try again.";
  if (/WinAnsi|cannot encode/i.test(m)) return "Some letters here are not in pulp’s built-in font, which covers Western European text. Remove them (for example ₹, emoji or Hindi) and try again.";
  if (/memory|allocation|array length|too large/i.test(m)) return "The file is too big for this browser tab. Close other tabs, or split the PDF and do it in parts.";
  if (/failed to (load|fetch)|network|dynamically imported/i.test(m)) return "A part of pulp could not be loaded. Check your connection and try again.";
  if (/could not be decoded|decode/i.test(m)) return "This browser can’t open that picture. Save it as JPG or PNG and add it again.";
  if (/no PDF header|failed to parse|invalid (pdf|object)|expected instance|trailer|xref/i.test(m)) return "This PDF is damaged. Run “Fix a broken PDF” on it first.";
  return `That did not work: ${m}. Try again, or run “Fix a broken PDF” on the file first.`;
}
