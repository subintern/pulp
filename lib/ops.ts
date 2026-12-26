// Chainable single-PDF operations: bytes in → bytes out, no React.
//
// This is the shared engine the reference site hides behind "46 tools" — most
// tools are a thin UI over one of these ops. Extracting them here lets the
// Workflow tool chain several in sequence (compress → number → strip, etc.)
// without duplicating logic, and lets each standalone tool page stay tiny.
//
// Everything runs in the browser. No file bytes leave the device.

import type { PDFDict, PDFDocument, PDFObject, PDFPage, PDFRawStream, PDFRef } from "pdf-lib";
import { penFor } from "@/lib/letters";
import { loadPdfLib } from "@/lib/pdf";
import { Say } from "@/lib/say";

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

/** The three named levels, as ladder rungs. */
export const COMPRESS_PRESETS: Record<string, CompressRung> = {
  light: { quality: "/printer", dpi: 300, jpeg: 80 },
  medium: { quality: "/ebook", dpi: 150, jpeg: 60 },
  heavy: { quality: "/screen", dpi: 72, jpeg: 40 },
};

/** Run Ghostscript once. Aborting ends its worker. */
export function runCompress(
  bytes: Uint8Array,
  rung: CompressRung,
  { signal, onPage }: { signal?: AbortSignal; onPage?: (page: number, total: number) => void } = {}
): Promise<Uint8Array> {
  const { promise, resolve, reject } = Promise.withResolvers<Uint8Array>();
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: "application/pdf" }));
  const worker = new Worker("/background-worker.js");
  const cleanup = () => {
    URL.revokeObjectURL(url);
    worker.terminate();
    signal?.removeEventListener("abort", onAbort);
  };
  const onAbort = () => {
    cleanup();
    reject(new DOMException("Stopped", "AbortError"));
  };
  signal?.addEventListener("abort", onAbort);
  worker.onmessage = async ({ data }) => {
    if (data?.type === "progress") return onPage?.(data.page, data.total);
    try {
      if (data.error) throw new Error(data.error);
      resolve(new Uint8Array(await (await fetch(data.pdfDataURL)).arrayBuffer()));
    } catch (err) {
      reject(err);
    } finally {
      cleanup();
    }
  };
  worker.onerror = () => {
    cleanup();
    reject(new Error("Failed to load the compressor."));
  };
  worker.postMessage({
    target: "wasm",
    data: {
      psDataURL: url,
      config: {
        quality: rung.quality,
        contentType: "auto",
        colorImageResolution: rung.dpi,
        grayImageResolution: rung.dpi,
        monoImageResolution: 300,
        embedFonts: true,
        optimizeFonts: true,
        jpegQuality: rung.jpeg,
      },
    },
  });
  return promise;
}

/** A place on the page as shown: fractions from the top left, for the middle of the text. */
export interface Spot {
  x: number;
  y: number;
}

/**
 * The page as the visitor sees it: its turn, the part of the sheet that shows (a crop box
 * counts only as far as the sheet goes), and the width and height after the turn.
 */
export function asShown(page: PDFPage) {
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const [sheet, crop] = [page.getMediaBox(), page.getCropBox()].map((r) => [Math.min(r.x, r.x + r.width), Math.min(r.y, r.y + r.height), Math.max(r.x, r.x + r.width), Math.max(r.y, r.y + r.height)]);
  const both = [Math.max(sheet[0], crop[0]), Math.max(sheet[1], crop[1]), Math.min(sheet[2], crop[2]), Math.min(sheet[3], crop[3])];
  const [x, y, right, top] = both[2] > both[0] && both[3] > both[1] ? both : sheet;
  const box = { x, y, width: right - x, height: top - y };
  const [w, h] = turn % 180 ? [box.height, box.width] : [box.width, box.height];
  return { turn, box, w, h };
}

/** The usual place for a page number or footer on a page `height` points high: the line stands 24 points above the edge. */
export const atFoot = (size: number, height: number): Spot => ({ x: 0.5, y: 1 - (24 + size * 0.35) / height });

/** “n / total” with the numbers filled in. A letter inside a word, or the n of n°, stays. */
export const numberText = (format: string, page: number, total: number) =>
  format.replace(/(?<![\p{L}\p{M}\p{N}_])(?:n|total)(?![\p{L}\p{M}\p{N}_°º])/gu, (word) => String(word === "n" ? page : total));

/** Today where the visitor is, as 2026-01-31. */
export function today(): string {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/**
 * Where to start drawing a line of text so that its middle lands on `spot` and it
 * reads upright (or tilted by `tilt` degrees) on the page as shown, whatever the
 * page's own rotation and crop box are.
 */
export function textAt(page: PDFPage, spot: Spot, width: number, size: number, tilt = 0): { x: number; y: number; angle: number } {
  const { turn, box, w, h } = asShown(page);
  const a = (tilt * Math.PI) / 180;
  // from the middle back along the line, then down to the baseline (y grows downwards here)
  const vx = spot.x * w - (Math.cos(a) * width) / 2 + Math.sin(a) * size * 0.35;
  const vy = spot.y * h + (Math.sin(a) * width) / 2 + Math.cos(a) * size * 0.35;
  const at = shownToPage(turn, box, vx, vy);
  return { ...at, angle: tilt + turn };
}

/** A point on the page as shown (points from the top left) in the page's own coordinates. */
export function shownToPage(turn: number, box: { x: number; y: number; width: number; height: number }, vx: number, vy: number): { x: number; y: number } {
  if (turn === 90) return { x: box.x + vy, y: box.y + vx };
  if (turn === 180) return { x: box.x + box.width - vx, y: box.y + vy };
  if (turn === 270) return { x: box.x + box.width - vy, y: box.y + box.height - vx };
  return { x: box.x + vx, y: box.y + box.height - vy };
}

/** Phone photos carry their rotation in EXIF, which PDF viewers ignore. */
export function jpegTurned(b: Uint8Array): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 2;
  while (o + 4 < v.byteLength) {
    const marker = v.getUint16(o);
    if (marker === 0xffe1 && v.getUint32(o + 4) === 0x45786966) {
      const t = o + 10;
      const le = v.getUint16(t) === 0x4949;
      const dir = t + v.getUint32(t + 4, le);
      const n = v.getUint16(dir, le);
      for (let i = 0; i < n; i++) {
        const e = dir + 2 + i * 12;
        if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le) > 1;
      }
      return false;
    }
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return false;
    o += 2 + v.getUint16(o + 2);
  }
  return false;
}

/**
 * A JPEG without what stands beside the picture: place, time, camera and owner, captions,
 * and the previews or clips some phones add behind its end. The pixels stay as they are.
 * Gives back the same bytes when there is nothing to take out.
 */
export function bareJpeg(b: Uint8Array): Uint8Array {
  const kept: Uint8Array[] = [];
  let from = 0;
  let o = 2;
  while (o + 4 <= b.length && b[o] === 0xff) {
    const marker = b[o + 1];
    if (marker === 0xff) {
      o++; // padding
      continue;
    }
    if (marker === 0xd9) break;
    const end = Math.min(b.length, o + 2 + ((b[o + 2] << 8) | b[o + 3]));
    const name = String.fromCharCode(...b.subarray(o + 4, o + 15));
    // only the size, the colour profile and Adobe's colour order matter for how it looks
    const looks = (marker === 0xe0 && name.startsWith("JFIF")) || (marker === 0xe2 && name === "ICC_PROFILE") || (marker === 0xee && name.startsWith("Adobe"));
    if (((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) && !looks) {
      kept.push(b.subarray(from, o));
      from = end;
    }
    o = end;
    if (marker !== 0xda) continue;
    // the pixels run up to the next real marker
    for (o = b.indexOf(0xff, o); o >= 0; o = b.indexOf(0xff, o + 1)) if (b[o + 1] && b[o + 1] !== 0xff && (b[o + 1] < 0xd0 || b[o + 1] > 0xd7)) break;
    if (o < 0) o = b.length;
  }
  if (b[o] === 0xff && b[o + 1] === 0xd9 && b.subarray(o + 2).some((v) => v && v !== 0x0a && v !== 0x0d && v !== 0x20)) {
    kept.push(b.subarray(from, o + 2));
    from = b.length;
  }
  if (!kept.length) return b;
  kept.push(b.subarray(from));
  const out = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of kept) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}

/** The photos in a PDF that still carry such data, each with the clean picture to put in its place. */
export async function photosWithData(doc: PDFDocument): Promise<[PDFRef, PDFRawStream][]> {
  const { decodePDFRawStream, PDFArray, PDFName, PDFRawStream } = await loadPdfLib();
  const [subtype, image, filter, parms, dct] = ["Subtype", "Image", "Filter", "DecodeParms", "DCTDecode"].map((n) => PDFName.of(n));
  const out: [PDFRef, PDFRawStream][] = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(subtype) !== image) continue;
    const packed = obj.dict.lookup(filter);
    const filters = packed instanceof PDFArray ? packed.asArray() : [packed];
    if (filters.at(-1) !== dct) continue;
    let { dict, contents } = obj;
    if (filters.length > 1) {
      // some apps pack the JPEG once more
      try {
        const outer = doc.context.obj({});
        outer.set(filter, doc.context.obj(filters.slice(0, -1) as (typeof dct)[]));
        contents = decodePDFRawStream(PDFRawStream.of(outer, contents)).decode();
      } catch {
        continue;
      }
      dict = dict.clone();
      dict.set(filter, dct);
      const last = dict.lookup(parms);
      if (last instanceof PDFArray) dict.set(parms, last.get(last.size() - 1));
    }
    if (contents[0] !== 0xff || contents[1] !== 0xd8) continue;
    const bare = bareJpeg(contents);
    if (bare !== contents) out.push([ref, PDFRawStream.of(dict, bare)]);
  }
  return out;
}

// --- the op registry --------------------------------------------------------
// updateMetadata: false keeps pdf-lib from writing its name and today's date into a file.

export const OPS: Record<string, Op> = {
  compress: {
    id: "compress",
    label: "compress",
    desc: "shrink with Ghostscript (light / medium / heavy)",
    defaults: { level: "medium" },
    run: async (bytes, params) => {
      const level = (params.level as string) || "medium";
      const out = await runCompress(bytes, COMPRESS_PRESETS[level] ?? COMPRESS_PRESETS.medium);
      // never hand back a bigger file than we were given
      return out.byteLength < bytes.byteLength ? out : bytes;
    },
  },

  stripMetadata: {
    id: "stripMetadata",
    label: "strip metadata",
    desc: "clear title/author/producer, other document info and photo data",
    defaults: {},
    run: async (bytes) => {
      const { PDFDocument, PDFDict, PDFName, PDFRawStream, PDFRef } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      const { context } = doc;
      const info = context.trailerInfo.Info;
      if (info instanceof PDFRef) context.delete(info);
      delete context.trailerInfo.Info;
      delete context.trailerInfo.ID; // the same in every copy, so it would lead back to the original
      for (const [ref, photo] of await photosWithData(doc)) context.assign(ref, photo);
      // pdf-lib saves even unreferenced objects. Remove both XMP references and
      // streams, including those attached to individual pages and images.
      const metadata = PDFName.of("Metadata");
      for (const [ref, obj] of context.enumerateIndirectObjects()) {
        const dict = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null;
        if (!dict) continue;
        const xmp = dict.get(metadata);
        if (xmp instanceof PDFRef && context.lookup(xmp) instanceof PDFRawStream) context.delete(xmp);
        dict.delete(metadata);
        if (obj instanceof PDFRawStream && dict.get(PDFName.of("Type")) === metadata) context.delete(ref);
      }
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
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const text = (params.text as string) || "CONFIDENTIAL";
      const pen = await penFor(doc, StandardFonts.HelveticaBold, text.includes("₹"));
      const opacity = clamp(Number(params.opacity ?? 0.15), 0.02, 1);
      const size = clamp(Number(params.size ?? 60), 8, 200);
      for (const page of doc.getPages()) {
        const { x, y, angle } = textAt(page, (params.at as Spot | null) ?? { x: 0.5, y: 0.5 }, pen.width(text, size), size, 45);
        pen.write(page, text, {
          x,
          y,
          size,
          color: rgb(0.5, 0.5, 0.5),
          opacity,
          rotate: degrees(angle),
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
      const { PDFDocument, StandardFonts, degrees, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const fmt = (params.format as string) || "n / total";
      const pen = await penFor(doc, StandardFonts.Helvetica, fmt.includes("₹"));
      const size = clamp(Number(params.size ?? 10), 6, 24);
      const pages = doc.getPages();
      pages.forEach((page, i) => {
        const label = numberText(fmt, i + 1, pages.length);
        const { x, y, angle } = textAt(page, (params.at as Spot | null) ?? atFoot(size, asShown(page).h), pen.width(label, size), size);
        pen.write(page, label, {
          x,
          y,
          size,
          color: rgb(0.35, 0.35, 0.35),
          rotate: degrees(angle),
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
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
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
      const lib = await loadPdfLib();
      const { PDFArray, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFNumber, PDFOptionList, PDFRef, PDFSignature, PDFStream, PDFString, PDFTextField } = lib;
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const { context } = doc;
      const form = doc.getForm();
      const root = form.acroForm.dict;
      const name = (key: string) => PDFName.of(key);
      const failed = (field: string) =>
        new Say(`pulp cannot draw the field “${field}”, so no field was locked. In the app you filled the form in with, print it to a new PDF and use that one.`);

      // The boxes come from the pages, because the form's own list can miss some. A box that is not
      // on the page now (hidden, or only there in print) is taken out and not drawn.
      const unseen = 1 | 2 | 32; // invisible, hidden, no view
      const boxes = new Map<PDFDict, PDFPage>();
      const gone: PDFObject[] = [];
      for (const page of doc.getPages()) {
        const notes = page.node.Annots()?.asArray() ?? [];
        const rest = notes.filter((ref) => {
          const box = context.lookup(ref);
          if (!(box instanceof PDFDict) || box.lookup(name("Subtype")) !== name("Widget")) return true;
          const flags = box.lookup(name("F"));
          if (!(flags instanceof PDFNumber && flags.asNumber() & unseen)) boxes.set(box, page);
          gone.push(ref);
          return false;
        });
        if (rest.length < notes.length) page.node.set(name("Annots"), context.obj(rest));
      }

      const valueOf = (box: PDFDict) => box.lookup(name("V")) ?? box.lookupMaybe(name("Parent"), PDFDict)?.lookup(name("V"));
      const looksOf = (box: PDFDict) => box.lookupMaybe(name("AP"), PDFDict)?.get(name("N"));

      // Fields without a look get one, and so do all with words in them if the file says their looks are out of date.
      const old = root.lookup(name("NeedAppearances")) === lib.PDFBool.True;
      for (const field of form.getFields()) {
        const seen = field.acroField.getWidgets().filter((w) => boxes.has(w.dict));
        const choice = field instanceof PDFDropdown || field instanceof PDFOptionList;
        const stale = old && (choice || field instanceof PDFTextField);
        if (field instanceof PDFSignature || !seen.some((w) => stale || !context.lookup(looksOf(w.dict)))) continue;
        try {
          // as readers show them: stars for a password, and a choice in its words, not its code
          if (field instanceof PDFTextField && field.isPassword()) field.setText("*".repeat(field.getText()?.length ?? 0));
          if (choice) {
            const options = field.acroField.getOptions();
            const words = field.acroField.getValues().map((v) => options.find((o) => o.value.decodeText() === v.decodeText())?.display ?? v);
            field.acroField.dict.set(name("V"), context.obj(words));
          }
          field.defaultUpdateAppearances(form.getDefaultFont());
        } catch {
          throw failed(field.getName());
        }
      }

      for (const [box, page] of boxes) {
        let ref = looksOf(box);
        const states = context.lookup(ref);
        if (states instanceof PDFDict) {
          const state = box.lookup(name("AS")) ?? valueOf(box) ?? name("Off");
          ref = state instanceof PDFName ? states.get(state) : undefined;
        }
        const look = context.lookup(ref);
        if (!(ref instanceof PDFRef && look instanceof PDFStream)) {
          // an empty signature or a box without a tick draws nothing, but words must not get lost
          const value = valueOf(box);
          if ((value instanceof PDFString || value instanceof PDFHexString) && value.decodeText()) throw failed(value.decodeText());
          continue;
        }
        const numbers = (key: string) => look.dict.lookupMaybe(name(key), PDFArray)?.asArray().map((n) => context.lookup(n, PDFNumber).asNumber());
        // a look is fitted into its box, wherever its own corner lies, as readers do it
        const rect = box.lookup(name("Rect"), PDFArray).asRectangle();
        const [x0, y0, x1, y1] = numbers("BBox") ?? [0, 0, rect.width, rect.height];
        const [a, b, c, d, e, f] = numbers("Matrix") ?? [1, 0, 0, 1, 0, 0];
        const xs = [a * x0 + c * y0, a * x0 + c * y1, a * x1 + c * y0, a * x1 + c * y1].map((x) => x + e);
        const ys = [b * x0 + d * y0, b * x0 + d * y1, b * x1 + d * y0, b * x1 + d * y1].map((y) => y + f);
        const [left, low] = [Math.min(...xs), Math.min(...ys)];
        const [kx, ky] = [Math.abs(rect.width) / (Math.max(...xs) - left), Math.abs(rect.height) / (Math.max(...ys) - low)];
        if (!Number.isFinite(kx) || !Number.isFinite(ky)) continue; // a look without a size shows nothing
        look.dict.set(name("Type"), name("XObject"));
        look.dict.set(name("Subtype"), name("Form"));
        const layer = box.get(name("OC"));
        if (layer) look.dict.set(name("OC"), layer); // what a layer hides stays in that layer
        page.pushOperators(
          lib.pushGraphicsState(),
          lib.concatTransformationMatrix(kx, 0, 0, ky, Math.min(rect.x, rect.x + rect.width) - left * kx, Math.min(rect.y, rect.y + rect.height) - low * ky),
          lib.drawObject(page.node.newXObject("FlatWidget", ref)),
          lib.popGraphicsState()
        );
      }

      const remove = (refs: PDFObject[] = []) => {
        for (const ref of refs) {
          const field = context.lookup(ref);
          if (ref instanceof PDFRef) context.delete(ref);
          if (field instanceof PDFDict) remove(field.lookupMaybe(name("Kids"), PDFArray)?.asArray());
        }
      };
      remove(root.lookupMaybe(name("Fields"), PDFArray)?.asArray());
      remove(gone);
      root.set(name("Fields"), context.obj([]));
      return doc.save();
    },
  },

  headerFooter: {
    id: "headerFooter",
    label: "header / footer",
    desc: "add a header and/or footer — tokens: {page} {total} {date}",
    defaults: { header: "", footer: "{page} / {total}", size: 10 },
    run: async (bytes, params) => {
      const { PDFDocument, StandardFonts, degrees, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const pen = await penFor(doc, StandardFonts.Helvetica, `${params.header}${params.footer}`.includes("₹"));
      const size = clamp(Number(params.size ?? 10), 6, 24);
      const date = today();
      const pages = doc.getPages();
      const fill = (tpl: string, i: number) =>
        tpl
          .replace(/\{total\}/g, String(pages.length))
          .replace(/\{page\}/g, String(i + 1))
          .replace(/\{date\}/g, date);
      pages.forEach((page, i) => {
        const { h } = asShown(page);
        const draw = (raw: string, spot: Spot) => {
          const text = fill(raw, i);
          if (!text) return;
          const { x, y, angle } = textAt(page, spot, pen.width(text, size), size);
          pen.write(page, text, { x, y, size, color: rgb(0.35, 0.35, 0.35), rotate: degrees(angle) });
        };
        draw((params.header as string) || "", { x: 0.5, y: (24 + size * 0.65) / h });
        draw((params.footer as string) || "", atFoot(size, h));
      });
      return doc.save();
    },
  },

  crop: {
    id: "crop",
    label: "crop margins",
    desc: "hide a strip along each edge of every page, in points",
    defaults: { top: 0, right: 0, bottom: 0, left: 0 },
    run: async (bytes, params) => {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const top = Math.max(0, Number(params.top ?? 0));
      const right = Math.max(0, Number(params.right ?? 0));
      const bottom = Math.max(0, Number(params.bottom ?? 0));
      const left = Math.max(0, Number(params.left ?? 0));
      for (const page of doc.getPages()) {
        // the edges are the ones the visitor sees, also on a turned page
        const { turn, box, w, h } = asShown(page);
        const [l, t] = [Math.min(left, w - 1), Math.min(top, h - 1)];
        const a = shownToPage(turn, box, l, t);
        const b = shownToPage(turn, box, Math.max(l + 1, w - right), Math.max(t + 1, h - bottom));
        page.setCropBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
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
      const { PDFDocument, PDFArray, PDFDict, PDFName, PDFNumber, PDFRef } = await loadPdfLib();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const [CONTENTS, RESOURCES, FLAGS] = ["Contents", "Resources", "F"].map((n) => PDFName.of(n));
      const drawn = new Set<PDFRef>();
      for (const page of doc.getPages()) {
        const { turn, box } = asShown(page);
        const [w, h] = turn % 180 ? [841.89, 595.28] : [595.28, 841.89];
        const scale = Math.min(w / box.width, h / box.height);
        const [x, y] = [box.x * scale, box.y * scale];
        // What is drawn goes back on as one piece, cut to the part that showed. The rest of the page
        // stays: its turn, links, notes and form answers, which only need the same scale.
        const contents = page.node.Contents();
        if (contents) {
          const piece = await doc.embedPage(page, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
          await piece.embed();
          const parts = page.node.Contents();
          for (const ref of parts instanceof PDFArray ? parts.asArray() : []) if (ref instanceof PDFRef) drawn.add(ref);
          page.node.delete(CONTENTS);
          page.node.set(RESOURCES, doc.context.obj({ Font: {}, XObject: {}, ExtGState: {} }));
          page.drawPage(piece, { x, y, xScale: scale, yScale: scale });
        }
        page.scaleAnnotations(scale, scale);
        const annots = page.node.Annots();
        for (let i = 0; i < (annots?.size() ?? 0); i++) {
          // one that lay in a trimmed strip must not turn up in the new margin
          const note = annots!.lookup(i);
          const rect = note instanceof PDFDict ? note.lookup(PDFName.of("Rect")) : null;
          if (!(note instanceof PDFDict) || !(rect instanceof PDFArray) || note.lookup(PDFName.of("Subtype")) === PDFName.of("Popup")) continue;
          const r = rect.asRectangle();
          if (r.x < x + box.width * scale && r.x + r.width > x && r.y < y + box.height * scale && r.y + r.height > y) continue;
          const flags = note.lookup(FLAGS);
          note.set(FLAGS, PDFNumber.of((flags instanceof PDFNumber ? flags.asNumber() : 0) | 2)); // 2: hidden
        }
        for (const name of ["BleedBox", "TrimBox", "ArtBox", "UserUnit"]) page.node.delete(PDFName.of(name));
        const [left, bottom] = [x - (w - box.width * scale) / 2, y - (h - box.height * scale) / 2];
        page.setMediaBox(left, bottom, w, h);
        page.setCropBox(left, bottom, w, h);
      }
      for (const ref of drawn) doc.context.delete(ref);
      return doc.save();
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
