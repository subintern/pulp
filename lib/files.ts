// What a file is, and what a visitor most likely wants to do with it.
// No PDF engine is loaded here: the front page can import this for free.

import type { Kind } from "@/lib/tools";

export const ACCEPT =
  "application/pdf,.pdf,image/*,.heic,.heif,.doc,.docx,.xls,.xlsx,.xlsm,.csv,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Two different files can have the same name, size and modification time.
const ids = new WeakMap<File, number>();
let nextId = 1;
export function fileId(file: File) {
  let id = ids.get(file);
  if (!id) ids.set(file, (id = nextId++));
  return id;
}

/** The file as it was opened, for each copy made of it because the browser can't show it.
 * null: a reload kept only the copy. */
export const originals = new WeakMap<File, File | null>();

export function kindOf(f: File): Kind {
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
  if (f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(f.name)) return "image";
  if (/\.docx?$/i.test(f.name)) return "word";
  if (/\.(xlsx?|xlsm)$/i.test(f.name)) return "excel";
  if (f.type === "text/csv" || /\.csv$/i.test(f.name)) return "csv";
  return "other";
}

export const KIND_NAME: Record<Kind, string> = {
  pdf: "PDF",
  image: "photo",
  word: "Word file",
  excel: "Excel file",
  csv: "CSV file",
  other: "file",
};

export const baseName = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, "") || name;

export interface DocInfo {
  pages: number;
  /** page sizes in points, as shown (rotation applied) */
  sizes: [number, number][];
  /** needs a password to open */
  locked: boolean;
  /** opens, but the author switched off editing */
  restricted: boolean;
  hasText: boolean;
  broken: boolean;
}

export interface Suggestion {
  slug: string;
  why?: string;
}

/** The likely next steps, best first. */
export function suggest(files: File[], active: number, info: DocInfo | null): Suggestion[] {
  const kinds = files.map(kindOf);
  const pdfs = kinds.filter((k) => k === "pdf").length;
  const photos = kinds.filter((k) => k === "image").length;
  const file = files[active];
  const kind = kinds[active];
  if (!file) return [];
  if (files.length > 1 && pdfs > 0 && kinds.every((k) => k === "pdf" || k === "image")) {
    const next: Suggestion[] = [{ slug: "merge", why: `${files.length} files` }];
    if (pdfs === 2 && files.length === 2) next.push({ slug: "compare" });
    return kind === "pdf" ? [...next, { slug: "compress" }, { slug: "organize" }] : next;
  }
  if (kind === "image") return [{ slug: "images-to-pdf", why: photos > 1 ? `${photos} photos` : undefined }, { slug: "scan", why: "for photos of paper" }];
  if (kind === "word") return [{ slug: "word-to-pdf" }];
  if (kind === "excel") return [{ slug: "excel-to-pdf" }];
  if (kind === "csv") return [{ slug: "csv-to-pdf" }];
  if (kind === "other") return [{ slug: "share" }, { slug: "fingerprint" }];
  if (info?.locked) return [{ slug: "unlock", why: "this PDF asks for one" }];
  if (info?.restricted) return [{ slug: "unlock", why: "this PDF is protected against changes" }, { slug: "extract-text" }, { slug: "pdf-to-images" }];
  if (info?.broken) return [{ slug: "repair", why: "this PDF does not open" }];

  const out: Suggestion[] = [];
  const perPage = file.size / Math.max(1, info?.pages ?? 1);
  const big = file.size > 1024 * 1024 || perPage > 400 * 1024;
  if (big) out.push({ slug: "compress", why: `${(file.size / 1024 / 1024).toFixed(1)} MB now` });
  if (info && !info.hasText) out.push({ slug: "ocr", why: "the pages are pictures" });
  if (info && info.pages > 1) out.push({ slug: "organize", why: `${info.pages} pages` }, { slug: "split" });
  out.push({ slug: "sign" }, { slug: "encrypt" });
  if (info?.hasText) out.push({ slug: "edit-text" }, { slug: "pdf-to-word" });
  out.push({ slug: "pdf-to-images" }, { slug: "page-numbers" }, { slug: "redact" });
  if (!big) out.push({ slug: "compress" });
  return out.slice(0, 6);
}
