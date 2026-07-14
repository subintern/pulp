// Chainable single-PDF operations: bytes in → bytes out, no React.
//
// This is the shared engine the reference site hides behind "46 tools" — most
// tools are a thin UI over one of these ops. Extracting them here lets the
// Workflow tool chain several in sequence (compress → number → strip, etc.)
// without duplicating logic, and lets each standalone tool page stay tiny.
//
// Everything runs in the browser. No file bytes leave the device.

import { loadPdfLib } from "@/lib/pdf";

export interface OpContext {
  onProgress?: (msg: string) => void;
}

export type OpParams = Record<string, unknown>;

export interface Op {
  id: string;
  label: string;
  desc: string;
  /** Default params, shown/edited by the standalone tool page. */
  defaults: OpParams;
  run: (bytes: Uint8Array, params: OpParams, ctx?: OpContext) => Promise<Uint8Array>;
}

// --- compress: drives the Ghostscript-WASM worker ---------------------------

interface GsConfig {
  quality: string;
  contentType: "auto";
  colorImageResolution: number;
  grayImageResolution: number;
  monoImageResolution: number;
  downsampling: "Bicubic";
  embedFonts: boolean;
  optimizeFonts: boolean;
  jpegQuality: number;
}

const COMPRESS_LEVELS: Record<string, GsConfig> = {
  light: gs("/printer", 300, 80),
  medium: gs("/ebook", 150, 60),
  heavy: gs("/screen", 72, 40),
};

/** One rung of a compression ladder, independent of how Ghostscript is driven. */
export interface CompressRung {
  quality: string;
  dpi: number;
  jpeg: number;
}

/**
 * Target-size ladder: try each rung in order, stop at the first output that
 * fits under the requested size. Shared by the web CompressTool (WASM worker)
 * and the CLI's `--target` flag (gs binary), so the two can't drift.
 */
export const TARGET_LADDER: CompressRung[] = [
  { quality: "/ebook", dpi: 150, jpeg: 60 },
  { quality: "/screen", dpi: 110, jpeg: 55 },
  { quality: "/screen", dpi: 90, jpeg: 45 },
  { quality: "/screen", dpi: 72, jpeg: 38 },
  { quality: "/screen", dpi: 60, jpeg: 30 },
  { quality: "/screen", dpi: 50, jpeg: 22 },
];

/** The three named levels, as ladder rungs (same numbers as COMPRESS_LEVELS). */
export const COMPRESS_PRESETS: Record<string, CompressRung> = {
  light: { quality: "/printer", dpi: 300, jpeg: 80 },
  medium: { quality: "/ebook", dpi: 150, jpeg: 60 },
  heavy: { quality: "/screen", dpi: 72, jpeg: 40 },
};

function gs(quality: string, dpi: number, jpeg: number): GsConfig {
  return {
    quality,
    contentType: "auto",
    colorImageResolution: dpi,
    grayImageResolution: dpi,
    monoImageResolution: 300,
    downsampling: "Bicubic",
    embedFonts: true,
    optimizeFonts: true,
    jpegQuality: jpeg,
  };
}

export function runCompress(bytes: Uint8Array, config: GsConfig): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker("/background-worker.js");
    const cleanup = () => {
      URL.revokeObjectURL(url);
      try {
        worker.terminate();
      } catch {}
    };
    worker.onmessage = async (e) => {
      if (e.data?.type === "progress") return;
      try {
        if (e.data.error) throw new Error(e.data.error);
        const buf = await (await fetch(e.data.pdfDataURL)).arrayBuffer();
        resolve(new Uint8Array(buf));
      } catch (err) {
        reject(err);
      } finally {
        cleanup();
      }
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("compression worker failed"));
    };
    worker.postMessage({ data: { psDataURL: url, config }, target: "wasm" });
  });
}

// --- the op registry --------------------------------------------------------

export const OPS: Record<string, Op> = {
  compress: {
    id: "compress",
    label: "compress",
    desc: "shrink with Ghostscript (light / medium / heavy)",
    defaults: { level: "medium" },
    run: async (bytes, params) => {
      const level = (params.level as string) || "medium";
      const config = COMPRESS_LEVELS[level] ?? COMPRESS_LEVELS.medium;
      const out = await runCompress(bytes, config);
      // never hand back a bigger file than we were given
      return out.byteLength < bytes.byteLength ? out : bytes;
    },
  },

  stripMetadata: {
    id: "stripMetadata",
    label: "strip metadata",
    desc: "clear title/author/producer and other document info",
    defaults: {},
    run: async (bytes) => {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      doc.setTitle("");
      doc.setAuthor("");
      doc.setSubject("");
      doc.setKeywords([]);
      doc.setCreator("");
      doc.setProducer("");
      const epoch = new Date(0);
      try {
        doc.setCreationDate(epoch);
        doc.setModificationDate(epoch);
      } catch {}
      return doc.save();
    },
  },

  watermark: {
    id: "watermark",
    label: "watermark",
    desc: "stamp diagonal text across every page",
    defaults: { text: "CONFIDENTIAL", opacity: 0.15, size: 60 },
    run: async (bytes, params) => {
      const { PDFDocument, StandardFonts, degrees, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const text = (params.text as string) || "CONFIDENTIAL";
      const opacity = clamp(Number(params.opacity ?? 0.15), 0.02, 1);
      const size = clamp(Number(params.size ?? 60), 8, 200);
      for (const page of doc.getPages()) {
        const { width, height } = page.getSize();
        const textW = font.widthOfTextAtSize(text, size);
        page.drawText(text, {
          x: width / 2 - (textW / 2) * Math.SQRT1_2,
          y: height / 2 - (size / 2) * Math.SQRT1_2,
          size,
          font,
          color: rgb(0.5, 0.5, 0.5),
          opacity,
          rotate: degrees(45),
        });
      }
      return doc.save();
    },
  },

  pageNumbers: {
    id: "pageNumbers",
    label: "page numbers",
    desc: "add “n / total” to the bottom of every page",
    defaults: { format: "n / total", size: 10 },
    run: async (bytes, params) => {
      const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const fmt = (params.format as string) || "n / total";
      const size = clamp(Number(params.size ?? 10), 6, 24);
      const pages = doc.getPages();
      pages.forEach((page, i) => {
        const label = fmt
          .replace(/\btotal\b/g, String(pages.length))
          .replace(/\bn\b/g, String(i + 1));
        const { width } = page.getSize();
        const textW = font.widthOfTextAtSize(label, size);
        page.drawText(label, {
          x: width / 2 - textW / 2,
          y: 24,
          size,
          font,
          color: rgb(0.35, 0.35, 0.35),
        });
      });
      return doc.save();
    },
  },

  rotate: {
    id: "rotate",
    label: "rotate",
    desc: "turn every page 90 / 180 / 270°",
    defaults: { degrees: 90 },
    run: async (bytes, params) => {
      const { PDFDocument, degrees } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const turn = ((Number(params.degrees ?? 90) % 360) + 360) % 360;
      for (const page of doc.getPages()) {
        const current = page.getRotation().angle;
        page.setRotation(degrees((current + turn) % 360));
      }
      return doc.save();
    },
  },

  flatten: {
    id: "flatten",
    label: "flatten",
    desc: "bake form fields so they can't be edited",
    defaults: {},
    run: async (bytes) => {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      try {
        doc.getForm().flatten();
      } catch {
        // no form / already flat — a plain re-save is still a valid no-op
      }
      return doc.save();
    },
  },

  headerFooter: {
    id: "headerFooter",
    label: "header / footer",
    desc: "add a header and/or footer — tokens: {page} {total} {date}",
    defaults: { header: "", footer: "{page} / {total}", size: 10 },
    run: async (bytes, params) => {
      const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const size = clamp(Number(params.size ?? 10), 6, 24);
      const today = new Date().toISOString().slice(0, 10);
      const pages = doc.getPages();
      const fill = (tpl: string, i: number) =>
        tpl
          .replace(/\{total\}/g, String(pages.length))
          .replace(/\{page\}/g, String(i + 1))
          .replace(/\{date\}/g, today);
      pages.forEach((page, i) => {
        const { width, height } = page.getSize();
        const draw = (raw: string, y: number) => {
          const text = fill(raw, i);
          if (!text) return;
          const w = font.widthOfTextAtSize(text, size);
          page.drawText(text, { x: width / 2 - w / 2, y, size, font, color: rgb(0.35, 0.35, 0.35) });
        };
        draw((params.header as string) || "", height - 24 - size);
        draw((params.footer as string) || "", 24);
      });
      return doc.save();
    },
  },

  crop: {
    id: "crop",
    label: "crop margins",
    desc: "trim points off each edge of every page",
    defaults: { top: 0, right: 0, bottom: 0, left: 0 },
    run: async (bytes, params) => {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const top = Math.max(0, Number(params.top ?? 0));
      const right = Math.max(0, Number(params.right ?? 0));
      const bottom = Math.max(0, Number(params.bottom ?? 0));
      const left = Math.max(0, Number(params.left ?? 0));
      for (const page of doc.getPages()) {
        const { x, y, width, height } = page.getCropBox();
        const w = Math.max(1, width - left - right);
        const h = Math.max(1, height - top - bottom);
        page.setCropBox(x + left, y + bottom, w, h);
      }
      return doc.save();
    },
  },

  resizeA4: {
    id: "resizeA4",
    label: "resize to A4",
    desc: "fit every page onto a centered A4 sheet",
    defaults: {},
    run: async (bytes) => {
      const { PDFDocument } = await loadPdfLib();
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const out = await PDFDocument.create();
      const A4: [number, number] = [595.28, 841.89];
      const pages = src.getPages();
      for (let i = 0; i < pages.length; i++) {
        const embedded = await out.embedPage(pages[i]);
        const { width, height } = pages[i].getSize();
        const scale = Math.min(A4[0] / width, A4[1] / height);
        const w = width * scale;
        const h = height * scale;
        const sheet = out.addPage(A4);
        sheet.drawPage(embedded, {
          x: (A4[0] - w) / 2,
          y: (A4[1] - h) / 2,
          xScale: scale,
          yScale: scale,
        });
      }
      return out.save();
    },
  },
};

function clamp(n: number, lo: number, hi: number) {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

// --- workflow runner --------------------------------------------------------

export interface WorkflowStep {
  opId: string;
  params?: OpParams;
}

export interface StepEvents {
  onStepStart?: (index: number, op: Op) => void;
  onStepDone?: (index: number, op: Op) => void;
}

/** Run steps in order, feeding each op's output into the next. */
export async function runWorkflow(
  bytes: Uint8Array,
  steps: WorkflowStep[],
  events: StepEvents = {}
): Promise<Uint8Array> {
  let current = bytes;
  for (let i = 0; i < steps.length; i++) {
    const op = OPS[steps[i].opId];
    if (!op) throw new Error(`unknown step “${steps[i].opId}”`);
    events.onStepStart?.(i, op);
    current = await op.run(current, { ...op.defaults, ...steps[i].params });
    events.onStepDone?.(i, op);
  }
  return current;
}
