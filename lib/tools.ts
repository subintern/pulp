export interface ToolMeta {
  slug: string;
  name: string;
  blurb: string;
  status?: "core" | "extra";
}

export const TOOLS: ToolMeta[] = [
  { slug: "workflow", name: "workflow", blurb: "chain tools into one pipeline", status: "core" },
  { slug: "merge", name: "merge", blurb: "combine PDFs — reorder whole files or individual pages" },
  { slug: "split", name: "split", blurb: "cut visually between pages, extract ranges, or re-stitch" },
  { slug: "organize", name: "organize", blurb: "reorder, rotate, delete pages visually" },
  { slug: "edit-text", name: "edit text", blurb: "edit the existing text in place", status: "extra" },
  { slug: "compress", name: "compress", blurb: "real ghostscript, compiled to wasm" },
  { slug: "images-to-pdf", name: "images → pdf", blurb: "jpg/png/webp into one document" },
  { slug: "scan", name: "scan", blurb: "photos of documents → clean scanned PDF", status: "extra" },
  { slug: "csv-to-pdf", name: "csv → pdf", blurb: "turn a CSV into a table PDF", status: "extra" },
  { slug: "pdf-to-images", name: "pdf → images", blurb: "render pages to png/jpg, zipped" },
  { slug: "create", name: "create", blurb: "markdown / text → PDF", status: "extra" },
  { slug: "word-to-pdf", name: "word → pdf", blurb: "convert a .docx to PDF", status: "extra" },
  { slug: "excel-to-pdf", name: "excel → pdf", blurb: "convert an .xlsx to a table PDF", status: "extra" },
  { slug: "pdf-to-word", name: "pdf → word", blurb: "PDF text → editable .docx", status: "extra" },
  { slug: "pdf-to-excel", name: "pdf → excel", blurb: "PDF tables → .xlsx spreadsheet", status: "extra" },
  { slug: "extract-text", name: "extract text", blurb: "pull the text layer to a .txt" },
  { slug: "ocr", name: "ocr", blurb: "read text from scanned PDFs, on-device", status: "extra" },
  { slug: "compare", name: "compare", blurb: "diff the text of two PDFs", status: "extra" },
  { slug: "watermark", name: "watermark", blurb: "stamp diagonal text on every page", status: "extra" },
  { slug: "page-numbers", name: "page numbers", blurb: "add “n / total” to every page", status: "extra" },
  { slug: "header-footer", name: "header / footer", blurb: "add headers & footers with tokens", status: "extra" },
  { slug: "rotate", name: "rotate", blurb: "turn every page 90/180/270°", status: "extra" },
  { slug: "invert", name: "invert", blurb: "flip colors for a dark-mode PDF", status: "extra" },
  { slug: "crop", name: "crop", blurb: "trim margins off every page", status: "extra" },
  { slug: "repair", name: "repair", blurb: "rebuild a broken PDF so it opens", status: "extra" },
  { slug: "inspect", name: "inspect", blurb: "read metadata; strip it in one click" },
  { slug: "fingerprint", name: "fingerprint", blurb: "SHA-256 / SHA-1 hash of any file", status: "extra" },
  { slug: "privacy-scan", name: "privacy scan", blurb: "find PII before you share the file" },
  { slug: "redact", name: "redact", blurb: "black out text permanently, not just hidden", status: "extra" },
  { slug: "encrypt", name: "encrypt", blurb: "password-protect (RC4-128 standard handler)" },
  { slug: "unlock", name: "unlock", blurb: "remove a password you know", status: "extra" },
  { slug: "share", name: "share", blurb: "send a file device-to-device, no server", status: "extra" },
];
