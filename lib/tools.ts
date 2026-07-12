export interface ToolMeta {
  slug: string;
  name: string;
  blurb: string;
  status?: "core" | "extra";
}

export const TOOLS: ToolMeta[] = [
  { slug: "workflow", name: "workflow", blurb: "chain tools into one pipeline", status: "core" },
  { slug: "merge", name: "merge", blurb: "combine PDFs into one, in order" },
  { slug: "split", name: "split", blurb: "extract ranges, explode to pages, or re-stitch" },
  { slug: "organize", name: "organize", blurb: "reorder, rotate, delete pages visually" },
  { slug: "compress", name: "compress", blurb: "real ghostscript, compiled to wasm" },
  { slug: "images-to-pdf", name: "images → pdf", blurb: "jpg/png/webp into one document" },
  { slug: "pdf-to-images", name: "pdf → images", blurb: "render pages to png/jpg, 144–600 dpi" },
  { slug: "extract-text", name: "extract text", blurb: "pull the text layer to a .txt" },
  { slug: "ocr", name: "ocr", blurb: "read text from scanned PDFs, on-device", status: "extra" },
  { slug: "watermark", name: "watermark", blurb: "stamp diagonal text on every page", status: "extra" },
  { slug: "page-numbers", name: "page numbers", blurb: "add “n / total” to every page", status: "extra" },
  { slug: "rotate", name: "rotate", blurb: "turn every page 90/180/270°", status: "extra" },
  { slug: "inspect", name: "inspect", blurb: "read metadata; strip it in one click" },
  { slug: "privacy-scan", name: "privacy scan", blurb: "find PII before you share the file" },
  { slug: "encrypt", name: "encrypt", blurb: "password-protect (RC4-128 standard handler)" },
];
