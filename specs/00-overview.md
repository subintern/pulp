# pulp — spec 00: overview

> demo subproject. Built as a capability demonstration: an agent was pointed at
> https://www.ihatepdf.cv/ and asked to "figure out how as much of this works as
> possible and make it part of subintern."

## what it is

**pulp** ("paper, pulped") is a fully client-side PDF toolkit. Every operation
runs in the visitor's browser — no uploads, no server-side processing, no
accounts, no limits. Close the tab and nothing persists.

## how the reference site works (reverse-engineered 2026-07-12)

ihatepdf.cv is a React/Vite SPA. Its trick is that "46 tools" are mostly thin
UIs over a handful of lazy-loaded CDN libraries:

- **pdf-lib** (`unpkg.com/pdf-lib@1.17.1`) — document surgery: merge, split,
  page copy/rotate/delete, metadata read/write, images→PDF.
- **pdf.js** (`pdfjsLib` global, worker via CDN) — rendering (thumbnails,
  PDF→image) and text extraction.
- **jspdf + pdfmake** — building new PDFs from scratch (invoices, markdown→pdf).
- **mammoth / docx-preview / marked** — office/markdown conversions.
- AI features (chat-with-pdf, summarize) call Google Gemini with a user key —
  the only non-local part.

Deeper findings from the shipped bundles (58 lazy chunks, prettified):

- **Compress is real Ghostscript compiled to WASM** (~14MB `gs-worker.wasm` +
  Emscripten loader), driven from an unminified `/background-worker.js` that
  builds `-sDEVICE=pdfwrite` distiller args (per-channel image DPI, `-dJPEGQ`,
  Bicubic downsampling, font subsetting). Three presets (light/medium/heavy =
  `/printer` 300dpi q80 · `/ebook` 150dpi q60 · `/screen` 72dpi q40) plus a
  target-size mode that walks a 6-step quality ladder until the output fits.
- **Encryption is a hand-rolled PDF Standard Security Handler R3** (MD5 + RC4
  128-bit) implemented in JS on top of pdf-lib's object model — pdf-lib itself
  can't encrypt.
- **Privacy scanner**: pdf.js text extraction + an India-aware PII regex table
  (Aadhaar, PAN, passport, Luhn-validated cards, bank a/c with keyword context,
  IFSC, GST, phone, email, IP, DOB) + metadata findings + invisible-text-layer
  detection (font size < 0.5 in the text items' transform).
- Everything else is straight pdf-lib/pdf.js: split has four modes (range
  expression, visual page picking, explode-all, merge-selected), organize
  renders 0.2-scale thumbnails and rebuilds via `copyPages` + `setRotation`,
  pdf→jpg uses scale presets 2/4.17/6.94/8.33 (≈144/300/500/600 DPI).

## pulp v0 scope

Same architecture, subintern's stack and design language. npm deps instead of
CDN globals (`pdf-lib`, `pdfjs-dist`), Next.js 16 static-ish app, terminal/TUI
tokens inherited from `www/`.

Ten tools, logic ported from the extracted bundles (not reinvented):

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
| privacy scan | `/privacy-scan` | ported PII ruleset + invisible-text + metadata findings |
| encrypt | `/encrypt` | ported MD5/RC4-128 Standard Security Handler R3 |

Non-goals for v0: OCR, office conversions, AI chat, e-sign, redaction,
whiteboard/P2P. All addable later; the seam is one file per tool.

Licensing note: `public/gs-worker.{js,wasm}` is an Emscripten build of
Ghostscript (AGPL) taken from the reference site's public assets;
redistribution is fine under AGPL. The per-tool logic is re-expressed in our
own TypeScript from reverse-engineered minified bundles; the reference site
publishes no license for its own code, so nothing of its UI is copied.

## principles

- **local-only is the product.** No `/api` routes touch file bytes. The privacy
  claim must stay verifiable from the network tab.
- one client component per tool, shared plumbing in `lib/pdf.ts` +
  `components/` (dropzone, file list, download button).
- pdf.js worker served from `public/pdf.worker.min.mjs` (copied from
  `pdfjs-dist` at postinstall) — no CDN dependency.
