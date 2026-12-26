# pulp — spec 00: overview

## what it is

**pulp** ("paper, pulped") is a fully client-side PDF toolkit. Every operation
runs in the visitor's browser — no uploads, no server-side processing, no
accounts, no limits. Close the tab and nothing readable stays behind (a reload of the
same tab finds the open files again, see `lib/keep.ts`).

## how the engines work

Most tools are thin UIs over two lazy-loaded libraries:

- **pdf-lib** — document surgery: merge, split, page copy/rotate/delete,
  metadata read/write, images→PDF.
- **pdf.js** (`pdfjs-dist`) — rendering (thumbnails, PDF→image) and text
  extraction.

The three that are not thin wrappers:

- **Compress is real Ghostscript compiled to WASM** (~14MB `gs-worker.wasm` +
  Emscripten loader), driven from `public/background-worker.js`, which builds
  `-sDEVICE=pdfwrite` distiller args (per-channel image DPI, `-dJPEGQ`,
  Bicubic downsampling, font subsetting). JPEGs are re-encoded
  (`-dPassThroughJPEGImages=false` plus a QFactor per preset): without that a photo scan came
  back larger than it went in and the original was returned. Three presets (light/medium/heavy =
  `/printer` 300dpi q80 · `/ebook` 150dpi q60 · `/screen` 72dpi q40) plus a
  target-size mode that walks a 6-step quality ladder until the output fits.
- **Encryption is a hand-written PDF Standard Security Handler R3** (MD5 + RC4
  128-bit) on top of pdf-lib's object model — pdf-lib itself can't encrypt.
- **Changing and removing text** uses `public/pdf-text/`, a WebAssembly build of reader-ops (MIT or
  Apache-2.0) that edits the page content itself. `engine/README.md` has the build and a comparison.
- **Privacy scanner**: pdf.js text extraction + an India-aware PII regex table
  (Aadhaar, PAN, passport, Luhn-validated cards, bank a/c with keyword context,
  IFSC, GST, phone, email, IP, DOB) + metadata findings + text too small to
  see (font size < 0.5 in the text items' transform). It also reads form fields, comments and links,
  and names the pages without text.

Everything else is straight pdf-lib/pdf.js: split has four modes (range
expression, visual page picking, explode-all, merge-selected), organize renders
0.2-scale thumbnails and rebuilds via `copyPages` + `setRotation`, pdf→jpg uses
scale presets 2/4.17/6.94/8.33 (≈144/300/500/600 DPI).

## the workspace

The front page takes a file and suggests next steps for it. The document then stays open while the
visitor moves between tools; every result is the input of the next step and can be undone. Each
tool still has its own URL and opens on its own. `AGENTS.md` maps the code.

## pulp v0 scope

Next.js 16 static-ish app, npm deps (`pdf-lib`, `pdfjs-dist`) rather than CDN
globals, Subintern design tokens from `subintern-www`.

Ten tools:

| tool | route | engine |
|---|---|---|
| merge | `/merge` | pdf-lib copyPages across N docs |
| split | `/split` | pdf-lib; range expression, explode-all, or merge-selected |
| organize | `/organize` | pdf.js thumbnails + pdf-lib rebuild (reorder / rotate / delete) |
| compress | `/compress` | **Ghostscript WASM** worker, their presets + target-size ladder |
| images → pdf | `/images-to-pdf` | pdf-lib embedJpg/embedPng, canvas-normalize exotic formats |
| pdf → images | `/pdf-to-images` | pdf.js canvas render, 144–600 DPI scale presets |
| extract text | `/extract-text` | pdf.js getTextContent, download .txt |
| inspect | `/inspect` | pdf-lib metadata read + one-click strip |
| privacy scan | `/privacy-scan` | ported PII ruleset + tiny text + metadata findings |
| encrypt | `/encrypt` | ported MD5/RC4-128 Standard Security Handler R3 |

Non-goals for v0: OCR, office conversions, AI chat, e-sign, redaction,
whiteboard/P2P. All addable later; the seam is one file per tool.

Licensing note: `public/gs-worker.{js,wasm}` is an Emscripten build of
Ghostscript, which is AGPL; redistribution is fine under AGPL. The per-tool
logic is our own TypeScript.

## principles

- **local-only is the product.** No `/api` routes touch file bytes. The privacy
  claim must stay verifiable from the network tab.
- one client component per tool inside the shared workspace (`components/Workspace.tsx`).
- pdf.js worker served from `public/pdf.worker.min.mjs` (copied from
  `pdfjs-dist` at postinstall) — no CDN dependency.
