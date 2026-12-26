// Document surgery off the main thread. The page stays responsive, and a job is
// cancelled by ending this worker. Runs in the visitor's browser like the rest.

import { zipSync } from "fflate";
import { decodePDFRawStream, degrees, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFPageLeaf, PDFRawStream, PDFString, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { encryptPdf } from "@/lib/encrypt";
import type { Jobs } from "@/lib/engine";
import { bareJpeg, OPS, photosWithData, shownToPage } from "@/lib/ops";
import { Say } from "@/lib/say";
import { rowsToPdf } from "@/lib/table-pdf";
import { pagesFrom } from "@/lib/take-pages";
import { writePdf } from "@/lib/write-pdf";

type Handlers = { [K in keyof Jobs]: (args: Jobs[K]["in"], progress: (done: number, total: number) => void) => Promise<Jobs[K]["out"]> };

const A4: [number, number] = [595.28, 841.89];

/** Phone photos carry their rotation in EXIF, which PDF viewers ignore. */
function jpegTurned(b: Uint8Array): boolean {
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

/** The most pixels Safari on a phone draws. A photo with more is made smaller. */
const MOST = 4096 * 4096;

async function toCanvas(file: Blob, side = Infinity) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, side / Math.max(bmp.width, bmp.height), Math.sqrt(MOST / (bmp.width * bmp.height)));
  const canvas = new OffscreenCanvas(Math.max(1, Math.floor(bmp.width * k)), Math.max(1, Math.floor(bmp.height * k)));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // a JPEG would show see-through parts black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return { canvas, ctx };
}

const bytesOf = async (canvas: OffscreenCanvas, type: string, quality?: number) =>
  new Uint8Array(await (await canvas.convertToBlob({ type, quality })).arrayBuffer());

/** Turns and moves pages in the file itself: bookmarks, form fields, links and layers stay. */
function inOrder(doc: PDFDocument, pages: { page: number; turn: number }[]) {
  const all = doc.getPages();
  const root = PDFName.of("Pages");
  const next = pages.map((p) => {
    const page = all[p.page];
    // what a page has from its branch of the page tree goes with it
    for (const key of PDFPageLeaf.InheritableEntries.map((k) => PDFName.of(k))) {
      const value = page.node.getInheritableAttribute(key);
      if (value) page.node.set(key, value);
    }
    if (p.turn) page.setRotation(degrees((page.getRotation().angle + p.turn) % 360));
    return page;
  });
  for (const { node } of next) node.set(PDFName.of("Parent"), doc.catalog.get(root)!);
  const tree = doc.catalog.lookup(root, PDFDict);
  tree.set(PDFName.of("Kids"), doc.context.obj(next.map((page) => page.ref)));
  tree.set(PDFName.of("Count"), PDFNumber.of(next.length));
}

const INFO_NAMES: Record<string, string> = { Creator: "Made with", Producer: "Saved by", CreationDate: "Created", ModDate: "Changed" };

// updateMetadata: false keeps pdf-lib from writing its name and today's date into a file.
const handlers: Handlers = {
  op: async ({ bytes, opId, params }) => OPS[opId].run(bytes, { ...OPS[opId].defaults, ...params }),

  rebuild: async ({ sources, pages }, progress) => {
    const out = await PDFDocument.create({ updateMetadata: false });
    // copy each source once, so pages that share fonts and pictures keep sharing them
    const copies: Map<number, PDFPage>[] = [];
    for (let s = 0; s < sources.length; s++) {
      const src = await PDFDocument.load(sources[s], { updateMetadata: false });
      if (sources.length === 1 && pages.length === new Set(src.getPages()).size) {
        inOrder(src, pages);
        return src.save();
      }
      const wanted = pages.filter((p) => p.src === s).map((p) => p.page);
      const copied = pagesFrom(src)(out, wanted);
      copies.push(new Map(wanted.map((n, i) => [n, copied[i]])));
      progress(s + 1, sources.length + 1);
    }
    for (const p of pages) {
      const page = copies[p.src].get(p.page)!;
      if (p.turn) page.setRotation(degrees((page.getRotation().angle + p.turn) % 360));
      out.addPage(page);
    }
    return out.save();
  },

  split: async ({ bytes, parts }, progress) => {
    const take = pagesFrom(await PDFDocument.load(bytes, { updateMetadata: false }));
    const out: { name: string; bytes: Uint8Array }[] = [];
    for (const part of parts) {
      const doc = await PDFDocument.create({ updateMetadata: false });
      for (const page of take(doc, part.pages)) doc.addPage(page);
      out.push({ name: part.name, bytes: await doc.save() });
      progress(out.length, parts.length);
    }
    return out;
  },

  zip: async ({ files }) => {
    return zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), { level: 0 }); // PDFs and pictures are packed already
  },

  encrypt: async ({ bytes, open, owner }) => {
    const out = await encryptPdf(bytes, open, owner || null);
    if (!out?.length) throw new Error("The password could not be added.");
    return out;
  },

  repair: async ({ bytes }) => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
    const pages = doc.getPageCount();
    if (!pages) throw new Error("There are no pages left to save in this file.");
    return { bytes: await doc.save({ useObjectStreams: false }), pages };
  },

  metadata: async ({ bytes }) => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const { context } = doc;
    const out: [string, string][] = [];
    const info = context.lookup(context.trailerInfo.Info);
    for (const [key, entry] of info instanceof PDFDict ? info.entries() : []) {
      const value = context.lookup(entry);
      if (!(value instanceof PDFString || value instanceof PDFHexString)) continue;
      const name = key.decodeText();
      let text = value.decodeText();
      try {
        if (name === "CreationDate" || name === "ModDate") text = value.decodeDate().toISOString();
      } catch {
        // a malformed date is shown as it stands
      }
      if (text) out.push([INFO_NAMES[name] ?? name, text]);
    }
    let xmp = doc.catalog.has(PDFName.of("Metadata"));
    const authors = new Set<string>();
    for (const [, obj] of context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of("Type")) !== PDFName.of("Metadata")) continue;
      xmp = true;
      try {
        const by = /<dc:creator>([^]*?)<\/dc:creator>/.exec(new TextDecoder().decode(decodePDFRawStream(obj).decode()))?.[1];
        if (by) authors.add(by.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
      } catch {
        // unreadable: still listed below
      }
    }
    if (xmp) out.push(["XMP", ["Embedded metadata", ...authors].filter(Boolean).join(", by ")]);
    const photos = (await photosWithData(doc)).length;
    if (photos) out.push(["Photos", `${photos} with data from the camera or app, which can hold place and time`]);
    return out;
  },

  photos: async ({ files, scan }, progress) => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const add = async (file: File) => {
      if (scan) {
        const { canvas, ctx } = await toCanvas(file, 3508); // A4 at 300 dpi
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = img.data;
        const curve = new Uint8ClampedArray(256);
        for (let v = 0; v < 256; v++) curve[v] = (v * scan.brightness - 127.5) * scan.contrast + 127.5;
        for (let p = 0; p < d.length; p += 4) {
          if (scan.gray) d[p] = d[p + 1] = d[p + 2] = curve[Math.round(0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2])];
          else {
            d[p] = curve[d[p]];
            d[p + 1] = curve[d[p + 1]];
            d[p + 2] = curve[d[p + 2]];
          }
        }
        ctx.putImageData(img, 0, 0);
        const pic = await doc.embedJpg(await bytesOf(canvas, "image/jpeg", 0.9));
        const [W, H] = pic.width > pic.height ? [A4[1], A4[0]] : A4;
        const k = Math.min(W / pic.width, H / pic.height);
        const [w, h] = [pic.width * k, pic.height * k];
        doc.addPage([W, H]).drawImage(pic, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
        return;
      }
      const raw = new Uint8Array(await file.arrayBuffer());
      const jpeg = raw[0] === 0xff && raw[1] === 0xd8;
      const png = raw[0] === 0x89 && raw[1] === 0x50;
      const photo = jpeg || /hei[cf]|avif|webp/i.test(`${file.type} ${file.name}`); // as a PNG these get ten times as big
      const pic =
        jpeg && !jpegTurned(raw)
          ? await doc.embedJpg(bareJpeg(raw))
          : photo
            ? await doc.embedJpg(await bytesOf((await toCanvas(file)).canvas, "image/jpeg", 0.94))
            : await doc.embedPng(png ? raw : await bytesOf((await toCanvas(file)).canvas, "image/png"));
      // no longer than A4, so that page numbers and text added later have a size one can read
      const k = Math.min(1, A4[1] / Math.max(pic.width, pic.height));
      const [w, h] = [pic.width * k, pic.height * k];
      doc.addPage([w, h]).drawImage(pic, { x: 0, y: 0, width: w, height: h });
    };
    for (let i = 0; i < files.length; i++) {
      await add(files[i]).catch(() => {
        throw new Say(`pulp could not use ${files[i].name}. Take it out, or save it as a smaller JPG and add that.`);
      });
      progress(i + 1, files.length);
    }
    return doc.save();
  },

  assemble: async ({ pages }) => {
    const out = await PDFDocument.create({ updateMetadata: false });
    for (const p of pages) {
      const pic = await out.embedJpg(p.jpeg);
      out.addPage([p.width, p.height]).drawImage(pic, { x: 0, y: 0, width: p.width, height: p.height });
    }
    return out.save();
  },

  retype: async ({ bytes, edits }) => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const faces = { sans: StandardFonts.Helvetica, serif: StandardFonts.TimesRoman, mono: StandardFonts.Courier };
    const fonts = new Map<string, PDFFont>();
    const pages = doc.getPages();
    for (const e of edits) {
      let font = fonts.get(e.font);
      if (!font) fonts.set(e.font, (font = await doc.embedFont(faces[e.font])));
      // cover the old words with white, then write the new ones on the same line, whichever way it runs
      const rotate = degrees(e.angle);
      const [cos, sin] = [Math.cos((e.angle * Math.PI) / 180), Math.sin((e.angle * Math.PI) / 180)];
      pages[e.page].drawRectangle({
        x: e.x - cos + sin * e.size * 0.25,
        y: e.y - sin - cos * e.size * 0.25,
        width: Math.max(e.width, font.widthOfTextAtSize(e.text, e.size)) + 2,
        height: e.size * 1.3,
        rotate,
        color: rgb(1, 1, 1),
      });
      if (e.text) pages[e.page].drawText(e.text, { x: e.x, y: e.y, size: e.size, rotate, font, color: rgb(0, 0, 0) });
    }
    return doc.save();
  },

  place: async ({ bytes, png, spots }) => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const pic = await doc.embedPng(png);
    const pages = doc.getPages();
    for (const s of spots) {
      const page = pages[s.page];
      const turn = ((page.getRotation().angle % 360) + 360) % 360;
      const box = page.getCropBox();
      const [w, h] = turn % 180 ? [box.height, box.width] : [box.width, box.height];
      const corner = shownToPage(turn, box, (s.x - s.w / 2) * w, (s.y + s.h / 2) * h);
      page.drawImage(pic, { ...corner, width: s.w * w, height: s.h * h, rotate: degrees(turn) });
    }
    return doc.save();
  },

  table: ({ rows }) => rowsToPdf(rows),

  write: ({ text, markdown, dark }) => writePdf(text, { markdown, dark }),
};

const port = self as unknown as {
  onmessage: (e: MessageEvent<{ id: number; job: keyof Jobs; args: never }>) => void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

port.onmessage = async ({ data: { id, job, args } }) => {
  try {
    const run = handlers[job] as (args: never, progress: (done: number, total: number) => void) => Promise<unknown>;
    const result = await run(args, (done, total) => port.postMessage({ id, done, total }));
    port.postMessage({ id, result }, result instanceof Uint8Array ? [result.buffer] : []);
  } catch (e) {
    port.postMessage({ id, error: (e as Error).message || String(e), say: e instanceof Say });
  }
};
