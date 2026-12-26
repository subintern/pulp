// A PDF that is nothing but pictures of pages, and the check that a saved one is.
// Writer and check share no code: the check reads the raw bytes and stops at the
// first one that does not belong there.

import { bareJpeg } from "@/lib/ops";
import { Say } from "@/lib/say";

/** Pixels to a point for a page of this size: 200 dpi, more for a page as small as a card, and never
 * more than a phone can draw. */
export const sharpness = ([w, h]: [number, number]) => Math.min(Math.max(200 / 72, Math.min(600 / 72, 1600 / Math.max(w, h))), 4090 / Math.sqrt(w * h), 16_000 / Math.max(w, h));

/** The picture of a page, ready for the file. A blob, which a browser can keep outside its memory. */
export interface Picture {
  data: Blob;
  kind: "photo" | "colour" | "grey";
  /** its size in pixels, and that of the page in points */
  pixels: [width: number, height: number];
  width: number;
  height: number;
}

const FORMS: Record<Picture["kind"], string> = {
  photo: "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",
  colour: "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode",
  grey: "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
};

/** How good the JPEG of a page with a photo or a scan is, of 100. */
export const PHOTO = 75;
/** A drawn page is read in strips of this many pixels, so that a phone does not hold it twice. */
const STRIP = 64;

type Drawing = { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };

/** What is on the page: tones that run into each other, as in a photo or a scan, somewhere on it, or
 * letters, lines and flat areas, with colour or without. */
function kindOf(g: Drawing, width: number, height: number): Picture["kind"] {
  let colour = false;
  for (let top = 0; top < height; top += STRIP) {
    const { data } = g.getImageData(0, top, width, Math.min(STRIP, height - top));
    const soft = new Uint16Array(Math.ceil(width / STRIP));
    for (let i = 4; i < data.length; i += 4) {
      const [r, gr, b] = [data[i], data[i + 1], data[i + 2]];
      const step = Math.max(Math.abs(r - data[i - 4]), Math.abs(gr - data[i - 3]), Math.abs(b - data[i - 2]));
      if (step > 0 && step < 24) soft[Math.floor(((i / 4) % width) / STRIP)]++;
      colour ||= Math.max(r, gr, b) - Math.min(r, gr, b) > 4;
    }
    if (soft.some((n) => n > (STRIP * STRIP) / 3)) return "photo";
  }
  return colour ? "colour" : "grey";
}

/** Pack a drawn page. Without a photo it stays as sharp as it was drawn and weighs a third of a JPEG:
 * all areas and lines keep their colour, only the soft edge of the letters gets fewer shades. */
export async function pack(g: Drawing, width: number, height: number, jpeg: () => Promise<Uint8Array>): Promise<Pick<Picture, "data" | "kind" | "pixels">> {
  const kind = kindOf(g, width, height);
  const pixels: Picture["pixels"] = [width, height];
  if (kind === "photo") return { data: new Blob([bareJpeg(await jpeg()) as BlobPart]), kind, pixels };
  const depth = kind === "grey" ? 1 : 3;
  const line = width * 4;
  const zip = new CompressionStream("deflate");
  const data = new Response(zip.readable).blob();
  const writer = zip.writable.getWriter();
  for (let top = 0; top < height; top += STRIP) {
    const rows = Math.min(STRIP, height - top);
    const { data: from } = g.getImageData(0, top - 1, width, rows + 2); // with the line above and below
    const out = new Uint8Array(width * rows * depth);
    const like = (i: number, j: number) => from[i] === from[j] && from[i + 1] === from[j + 1] && from[i + 2] === from[j + 2];
    for (let i = line, o = 0; o < out.length; i += 4) {
      // a neighbour is the same; up and down counts only for pale ones, such as thin lines and the paper in small letters
      const flat = like(i, i - 4) || like(i, i + 4) || (from[i + 1] > 216 && (like(i, i - line) || like(i, i + line)));
      for (let k = 0; k < depth; k++) out[o++] = flat ? from[i + k] : Math.round(from[i + k] / 51) * 51;
    }
    await writer.write(out);
  }
  await writer.close();
  return { data: await data, kind, pixels };
}

/** A new PDF from page pictures. No properties, no date, no app name. */
export function picturePdf(pages: Picture[]): Blob {
  const parts: BlobPart[] = [];
  const starts: number[] = [];
  let length = 0;
  const add = (part: string | Blob) => {
    const bytes = typeof part === "string" ? Uint8Array.from(part, (c) => c.charCodeAt(0)) : part;
    parts.push(bytes);
    length += typeof part === "string" ? part.length : part.size;
  };
  const object = (dict: string, stream?: string | Blob) => {
    starts.push(length);
    add(`${starts.length} 0 obj\n${dict}\n`);
    if (stream) {
      add("stream\n");
      add(stream);
      add("\nendstream\n");
    }
    add("endobj\n");
  };
  add("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  for (const { data, kind, pixels, width, height } of pages) {
    const at = starts.length + 1;
    const [w, h] = [width.toFixed(2), height.toFixed(2)];
    const draw = `${w} 0 0 ${h} 0 0 cm /P Do`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${at + 2} 0 R >> >> /Contents ${at + 1} 0 R >>`);
    object(`<< /Length ${draw.length} >>`, draw);
    object(`<< /Type /XObject /Subtype /Image /Width ${pixels[0]} /Height ${pixels[1]} ${FORMS[kind]} /Length ${data.size} >>`, data);
  }
  const xref = length;
  const size = starts.length + 1;
  add(`xref\n0 ${size}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

export const NOT_KEPT = "The new file failed the check, so pulp did not keep it. Your PDF is unchanged.";

const latin = new TextDecoder("latin1");

/** A picture as it stands in the file: the JPEG, or its bare lines with `depth` bytes to a pixel. */
export type Saved = { width: number; height: number } & ({ jpeg: Uint8Array } | { rows: Uint8Array; depth: number });

/** Shows `good` the picture of every page, one at a time, and gives the number of pages. Throws when it
 * says no, or when there is anything else in the file: every byte has to be part of the page tree, a
 * page, the line that draws its picture, the picture or the index. */
export async function onlyPictures(file: Blob, good: (picture: Saved, page: number) => boolean | Promise<boolean>): Promise<number> {
  let at = 0;
  const wrong = (): never => {
    throw new Say(NOT_KEPT);
  };
  const next = async (form: RegExp, most = 400): Promise<string[]> => {
    const found = form.exec(latin.decode(await bytesAt(file, at, most)));
    if (!found) return wrong();
    at += found[0].length;
    return found.slice(1);
  };
  const same = (a: unknown, b: unknown) => void (String(a) === String(b) || wrong());

  const starts: number[] = [];
  const object = async (form: RegExp, most?: number): Promise<string[]> => {
    starts.push(at);
    same((await next(/^(\d+) 0 obj\n/))[0], starts.length);
    return next(form, most);
  };
  await next(/^%PDF-1\.4\n%\xe2\xe3\xcf\xd3\n/);
  await object(/^<< \/Type \/Catalog \/Pages 2 0 R >>\nendobj\n/);
  const [count, kids] = await object(/^<< \/Type \/Pages \/Count (\d+) \/Kids \[([\d R]*)\] >>\nendobj\n/, 1_000_000);
  same(kids, Array.from({ length: Number(count) }, (_, i) => `${3 + i * 3} 0 R`).join(" "));
  for (let page = 1; page <= Number(count); page++) {
    const [w, h, picture, drawing] = await object(/^<< \/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 (\d+\.\d\d) (\d+\.\d\d)\] \/Resources << \/XObject << \/P (\d+) 0 R >> >> \/Contents (\d+) 0 R >>\nendobj\n/);
    same(drawing, starts.length + 1);
    same(picture, starts.length + 2);
    const [long, draw] = await object(/^<< \/Length (\d+) >>\nstream\n([^\n]*)\nendstream\nendobj\n/);
    same(draw, `${w} 0 0 ${h} 0 0 cm /P Do`);
    same(long, draw.length);
    const [pw, ph, space, filter, size] = await object(/^<< \/Type \/XObject \/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/Device(RGB|Gray) \/BitsPerComponent 8 \/Filter \/(DCT|Flate)Decode \/Length (\d+) >>\nstream\n/);
    const bytes = await bytesAt(file, at, Number(size));
    same(bytes.length, size);
    at += bytes.length;
    await next(/^\nendstream\nendobj\n/);
    const [wide, high, depth] = [Number(pw), Number(ph), space === "RGB" ? 3 : 1];
    const photo = filter === "DCT";
    if (photo && !(depth === 3 && onlyPixels(bytes, wide, high))) wrong();
    const saved: Saved = photo ? { width: wide, height: high, jpeg: bytes } : { width: wide, height: high, rows: (await unpacked(bytes, wide * high * depth)) ?? wrong(), depth };
    if (!(await good(saved, page))) wrong();
  }
  const index = at;
  same((await next(/^xref\n0 (\d+)\n0000000000 65535 f \n/))[0], starts.length + 1);
  for (const start of starts) same(Number((await next(/^(\d{10}) 00000 n \n/, 20))[0]), start);
  const [size, xref] = await next(/^trailer\n<< \/Size (\d+) \/Root 1 0 R >>\nstartxref\n(\d+)\n%%EOF\n/);
  same(size, starts.length + 1);
  same(xref, index);
  same(at, file.size);
  return Number(count);
}

const bytesAt = async (file: Blob, at: number, long: number) => new Uint8Array(await file.slice(at, at + long).arrayBuffer());

/** The lines of a packed picture: as many bytes as it has pixels, and nothing behind them. */
async function unpacked(b: Uint8Array, long: number): Promise<Uint8Array | null> {
  const lines = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  const rows = await new Response(lines).arrayBuffer().then((all) => new Uint8Array(all), () => null);
  if (rows?.length !== long) return null;
  // the last four bytes are the sum of the lines; with anything after them they are not
  let [low, high] = [1, 0];
  for (let i = 0; i < rows.length; ) {
    for (const end = Math.min(rows.length, i + 3800); i < end; i++) high += low += rows[i];
    [low, high] = [low % 65521, high % 65521];
  }
  return new DataView(b.buffer, b.byteOffset + b.length - 4).getUint32(0) === high * 65536 + low ? rows : null;
}

/** One colour JPEG of this size, without a note, a small copy of itself or anything behind its end. */
function onlyPixels(b: Uint8Array, width: number, height: number): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  let sized = false;
  for (let at = 2; b[at] === 0xff; ) {
    const marker = b[at + 1];
    if (marker === 0xd9) return sized && at + 2 === b.length;
    const long = (b[at + 2] << 8) | b[at + 3];
    const name = latin.decode(b.subarray(at + 4, at + 15));
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (sized || b[at + 9] !== 3 || height !== ((b[at + 5] << 8) | b[at + 6]) || width !== ((b[at + 7] << 8) | b[at + 8])) return false;
      sized = true;
    } else if (marker === 0xe0) {
      if (long !== 16 || !name.startsWith("JFIF\0")) return false; // longer: with a small copy
    } else if (marker === 0xe2) {
      if (name !== "ICC_PROFILE") return false;
    } else if (marker === 0xee) {
      if (long !== 14 || !name.startsWith("Adobe")) return false;
    } else if (![0xc4, 0xda, 0xdb, 0xdd].includes(marker)) return false; // tables, the pixels, restarts
    at += 2 + long;
    if (marker !== 0xda) continue;
    // the pixels run up to the next real marker
    for (at = b.indexOf(0xff, at); at >= 0 && (b[at + 1] === 0 || (b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7)); ) at = b.indexOf(0xff, at + 2);
    if (at < 0) return false;
  }
  return false;
}
