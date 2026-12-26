// A PDF that is nothing but pictures of pages, and the check that a saved one is.
// Writer and check share no code: the check reads the raw bytes and stops at the
// first one that does not belong there.

import { bareJpeg } from "@/lib/ops";
import type { PagePicture } from "@/lib/raster";
import { Say } from "@/lib/say";

/** Pixels to a point for a page of this size: 200 dpi, more for a page as small as a card, and never
 * more than a phone can draw. */
export const sharpness = ([w, h]: [number, number]) => Math.min(Math.max(200 / 72, Math.min(600 / 72, 1600 / Math.max(w, h))), 4090 / Math.sqrt(w * h), 16_000 / Math.max(w, h));

/** A new PDF from page pictures. Size in points; no properties, no date, no app name. */
export function picturePdf(pages: PagePicture[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const starts: number[] = [];
  let length = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? Uint8Array.from(part, (c) => c.charCodeAt(0)) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (dict: string, stream?: string | Uint8Array) => {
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
  for (const { jpeg, width, height } of pages) {
    const at = starts.length + 1;
    const [w, h] = [width.toFixed(2), height.toFixed(2)];
    const draw = `${w} 0 0 ${h} 0 0 cm /P Do`;
    const pixels = bareJpeg(jpeg);
    const [pw, ph] = sizeOf(pixels);
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${at + 2} 0 R >> >> /Contents ${at + 1} 0 R >>`);
    object(`<< /Length ${draw.length} >>`, draw);
    object(`<< /Type /XObject /Subtype /Image /Width ${pw} /Height ${ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pixels.length} >>`, pixels);
  }
  const xref = length;
  const size = starts.length + 1;
  add(`xref\n0 ${size}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const NOT_KEPT = "The new file failed the check, so pulp did not keep it. Your PDF is unchanged.";

const latin = new TextDecoder("latin1");

/** The pictures in the file, one a page. Throws when there is anything else in it: every byte has
 * to be part of the page tree, a page, the line that draws its picture, the picture or the index. */
export function onlyPictures(file: Uint8Array): Uint8Array[] {
  let at = 0;
  const wrong = (): never => {
    throw new Say(NOT_KEPT);
  };
  const next = (form: RegExp, most = 400): string[] => {
    const found = form.exec(latin.decode(file.subarray(at, at + most)));
    if (!found) return wrong();
    at += found[0].length;
    return found.slice(1);
  };
  const same = (a: unknown, b: unknown) => void (String(a) === String(b) || wrong());

  const starts: number[] = [];
  const object = (form: RegExp, most?: number): string[] => {
    starts.push(at);
    same(next(/^(\d+) 0 obj\n/)[0], starts.length);
    return next(form, most);
  };
  next(/^%PDF-1\.4\n%\xe2\xe3\xcf\xd3\n/);
  object(/^<< \/Type \/Catalog \/Pages 2 0 R >>\nendobj\n/);
  const [count, kids] = object(/^<< \/Type \/Pages \/Count (\d+) \/Kids \[([\d R]*)\] >>\nendobj\n/, file.length);
  same(kids, Array.from({ length: Number(count) }, (_, i) => `${3 + i * 3} 0 R`).join(" "));
  const pictures: Uint8Array[] = [];
  while (pictures.length < Number(count)) {
    const [w, h, picture, drawing] = object(/^<< \/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 (\d+\.\d\d) (\d+\.\d\d)\] \/Resources << \/XObject << \/P (\d+) 0 R >> >> \/Contents (\d+) 0 R >>\nendobj\n/);
    same(drawing, starts.length + 1);
    same(picture, starts.length + 2);
    const [long, draw] = object(/^<< \/Length (\d+) >>\nstream\n([^\n]*)\nendstream\nendobj\n/);
    same(draw, `${w} 0 0 ${h} 0 0 cm /P Do`);
    same(long, draw.length);
    const [pw, ph, size] = object(/^<< \/Type \/XObject \/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/);
    const jpeg = file.subarray(at, at + Number(size));
    if (!onlyPixels(jpeg, Number(pw), Number(ph))) wrong();
    at += jpeg.length;
    next(/^\nendstream\nendobj\n/);
    pictures.push(jpeg);
  }
  const index = at;
  same(next(/^xref\n0 (\d+)\n0000000000 65535 f \n/)[0], starts.length + 1);
  for (const start of starts) same(Number(next(/^(\d{10}) 00000 n \n/, 20)[0]), start);
  const [size, xref] = next(/^trailer\n<< \/Size (\d+) \/Root 1 0 R >>\nstartxref\n(\d+)\n%%EOF\n/);
  same(size, starts.length + 1);
  same(xref, index);
  same(at, file.length);
  return pictures;
}

/** Width and height as the picture itself has them. */
function sizeOf(jpeg: Uint8Array): [number, number] {
  let at = 2;
  while (at + 9 < jpeg.length && !(jpeg[at + 1] >= 0xc0 && jpeg[at + 1] <= 0xc2)) at += 2 + ((jpeg[at + 2] << 8) | jpeg[at + 3]);
  return [(jpeg[at + 7] << 8) | jpeg[at + 8], (jpeg[at + 5] << 8) | jpeg[at + 6]];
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
