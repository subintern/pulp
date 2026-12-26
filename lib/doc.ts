// The open documents: one pdf.js handle per file and a small cache of rendered
// pages, shared by every tool, so moving between tools never re-reads the file.
// Only imported after a file arrives.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfjs } from "@/lib/pdf";
import { fileId, type DocInfo } from "@/lib/files";
import { notLoaded, Say } from "@/lib/say";

const MAX_DOCS = 8;
const docs = new Map<File, Promise<PDFDocumentProxy>>();
const passwords = new WeakMap<File, string>();
const infos = new WeakMap<File, Promise<DocInfo>>();
const lost = new WeakMap<File, Promise<string[]>>();

/** Remember the password of a file the visitor just locked or opened. */
export function setPassword(file: File, password: string) {
  passwords.set(file, password);
  docs.delete(file);
}

export const passwordOf = (file: File) => passwords.get(file);

export function openDoc(file: File): Promise<PDFDocumentProxy> {
  const hit = docs.get(file);
  if (hit) {
    docs.delete(file);
    docs.set(file, hit);
    return hit;
  }
  const opening = (async () => {
    const pdfjs = await loadPdfjs();
    return pdfjs.getDocument({ data: await file.arrayBuffer(), password: passwords.get(file) }).promise;
  })();
  docs.set(file, opening);
  opening.catch(() => { if (docs.get(file) === opening) docs.delete(file); });
  if (docs.size > MAX_DOCS) {
    const [oldFile, old] = docs.entries().next().value!;
    docs.delete(oldFile);
    // A merge can be reading more than MAX_DOCS at once.
    old.then(async (d) => { await Promise.allSettled([infos.get(oldFile), lost.get(oldFile)]); await d.destroy(); }).catch(() => {});
  }
  return opening;
}

/** Is there next to nothing to read on this page: fewer letters than a sentence, or only a stamp
 * or page number that the page beside it has too? `texts`: the text of the pages. */
export function textless(texts: string[], at: number): boolean {
  const letters = texts[at].replace(/\s+/g, "");
  if (letters.length < 20) return true;
  const bare = (s: string | undefined) => s?.replace(/\s+/g, "").replace(/\d+/g, "#");
  return letters.length < 60 && [at - 1, at + 1].some((i) => bare(texts[i]) === bare(texts[at]));
}

export function getInfo(file: File): Promise<DocInfo> {
  const hit = infos.get(file);
  if (hit) return hit;
  const reading = (async (): Promise<DocInfo> => {
    const doc = await openDoc(file);
    const sizes: [number, number][] = [];
    const texts: string[] = []; // until a page has text of its own
    let hasText = false;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      sizes.push([vp.width, vp.height]);
      if (hasText) continue;
      const { items } = await page.getTextContent();
      texts.push(items.map((it) => ("str" in it ? it.str : "")).join(" "));
      hasText = i > 1 && !textless(texts, i - 2);
    }
    hasText ||= texts.length > 0 && !textless(texts, texts.length - 1);
    const allowed = await doc.getPermissions();
    return { pages: doc.numPages, sizes, locked: false, restricted: allowed !== null, hasText, broken: false };
  })().catch((e): DocInfo => {
    // the browser could not load pulp or read the file: that says nothing about the PDF
    if (notLoaded(e) || ["NotReadableError", "RangeError"].includes((e as Error).name)) {
      infos.delete(file);
      throw e;
    }
    const locked = (e as Error).name === "PasswordException";
    return { pages: 0, sizes: [], locked, restricted: false, hasText: false, broken: !locked };
  });
  infos.set(file, reading);
  return reading;
}

/** What the file has that a new PDF made from its pages does not get. For the tools that make one: opening a file does not wait for this. */
export function leftBehind(file: File): Promise<string[]> {
  const hit = lost.get(file);
  if (hit) return hit;
  const reading = (async () => {
    const doc = await openDoc(file);
    const outline = await doc.getOutline();
    const labels = await doc.getPageLabels();
    const { info } = await doc.getMetadata();
    // going through every field takes a while in a long form, so only where there are some
    const form = "IsAcroFormPresent" in info && info.IsAcroFormPresent;
    const fields = form ? (Object.values((await doc.getFieldObjects()) ?? {}).flat() as { type?: string }[]) : [];
    return [
      outline?.length ? "bookmarks" : "",
      labels?.some((label, i) => label !== String(i + 1)) ? "page labels" : "",
      fields.some((f) => f.type && f.type !== "signature" && f.type !== "button") ? "fillable fields" : "",
    ].filter(Boolean);
  })();
  lost.set(file, reading);
  reading.catch(() => lost.delete(file));
  return reading;
}

/** Open a locked file with the visitor's password, for every tool from now on. False: that is not the password. */
export async function unlockDoc(file: File, password: string): Promise<boolean> {
  // pdf.js sends one byte per letter to older locks, but some writers, pulp's too, stored letters like ü as UTF-8
  const spellings = /[^ -~]/.test(password) ? [password, String.fromCharCode(...new TextEncoder().encode(password))] : [password];
  for (const spelling of spellings) {
    setPassword(file, spelling);
    try {
      await openDoc(file);
      infos.delete(file); // it said locked; the next look reads the pages
      return true;
    } catch (e) {
      if ((e as Error).name !== "PasswordException") throw e;
    }
  }
  return false;
}

/** Files pulp locked itself: they open here, but other tools cannot edit them. */
export function markLocked(file: File, info: DocInfo, password: string) {
  setPassword(file, password);
  infos.set(file, Promise.resolve({ ...info, restricted: true }));
}

// --- drawn pages --------------------------------------------------------------

const drawn = new Map<string, HTMLCanvasElement>();
let area = 0;
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.unshift(r)); // newest request first: it is what is on screen
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function key(file: File, page: number, px: number) {
  return `${fileId(file)}:${page}:${px}`;
}

const bucket = (px: number) => Math.min(2400, Math.ceil(px / 200) * 200);

export function cachedPage(file: File, page: number, px: number) {
  return drawn.get(key(file, page, bucket(px)));
}

/** Draw page `page` (from 1) about `px` device pixels wide. */
export function drawPage(file: File, page: number, px: number, wanted: () => boolean): Promise<HTMLCanvasElement | null> {
  const w = bucket(px);
  const k = key(file, page, w);
  const hit = drawn.get(k);
  if (hit) {
    drawn.delete(k);
    drawn.set(k, hit);
    return Promise.resolve(hit);
  }
  return slot(async () => {
    if (!wanted()) return null;
    const again = drawn.get(k);
    if (again) return again;
    const canvas = await rasterPage(await openDoc(file), page, { width: w });
    drawn.set(k, canvas);
    area += canvas.width * canvas.height;
    const budget = matchMedia("(pointer: coarse)").matches ? 36e6 : 110e6;
    for (const [old, c] of drawn) {
      if (area <= budget || old === k) break;
      drawn.delete(old);
      area -= c.width * c.height;
    }
    return canvas;
  });
}

/** Let go of a file that is no longer open: its pdf.js document and its drawn pages. */
export function closeDoc(file: File) {
  const open = docs.get(file);
  docs.delete(file);
  open?.then(async (d) => { await Promise.allSettled([infos.get(file), lost.get(file)]); await d.destroy(); }).catch(() => {});
  for (const [k, c] of drawn) {
    if (!k.startsWith(`${fileId(file)}:`)) continue;
    drawn.delete(k);
    area -= c.width * c.height;
  }
}

const tooLarge = () => new Say("A page is too large for this browser to turn into a picture. Try it on a computer.");

/** Draw one page to a fresh canvas, by scale (1 = 72 dpi) or by width. */
export async function rasterPage(doc: PDFDocumentProxy, n: number, size: { scale: number } | { width: number }) {
  const page = await doc.getPage(n);
  const scale = "scale" in size ? size.scale : size.width / page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const canvasContext = canvas.getContext("2d", { alpha: false });
  if (!canvasContext) throw tooLarge();
  canvasContext.fillStyle = "#fff";
  canvasContext.fillRect(0, 0, canvas.width, canvas.height);
  // Safari gives a canvas it has no memory for without a word: it stays empty and reads as black
  if (canvasContext.getImageData(0, 0, 1, 1).data.every((v) => v === 0)) throw tooLarge();
  await page.render({ canvasContext, viewport } as Parameters<typeof page.render>[0]).promise;
  return canvas;
}

export async function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  if (!blob) throw tooLarge();
  return new Uint8Array(await blob.arrayBuffer());
}
