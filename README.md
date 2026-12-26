# pulp

**Paper, pulped.** A PDF toolkit that runs entirely on your machine — 33 tools in the browser at **[pulp.subintern.com](https://pulp.subintern.com)**, and useful headless equivalents for 31 of them in a CLI your shell (or your agent) can drive. Two stay in the browser: interactive WebRTC sharing, and placing a signature on the page.

The one claim the whole project is built around: **no file bytes ever leave the device.** No upload, no API route that accepts a file, no telemetry on file contents. Everything below happens in your browser tab or on your own machine.

## Two surfaces, one engine

|  | what it is |
|---|---|
| **web** (`app/`, `components/`) | 33 tools at [pulp.subintern.com](https://pulp.subintern.com). Next.js 16, installable as a PWA. Installed, it works offline, apart from Word, Excel, HEIC photos and reading scans, which fetch a library first. |
| **cli** (`cli/`) | The same operations as shell commands. Built for humans *and* for agents with a bash tool. See [`cli/README.md`](cli/README.md). |

Portable ops and the PII ruleset live in **`lib/`**, written as `bytes in → bytes out` so both surfaces import the same behavior. Headless runtime adapters live under `cli/src/`: pdf.js for text and page geometry, `@napi-rs/canvas` for browser-canvas equivalents, and local executables for Ghostscript compression, Tesseract OCR, and faithful LibreOffice conversion.

## The web app

```bash
npm install        # postinstall copies the pdf.js worker into public/
npm run dev
```

33 tools, among them:

- **on the page** — find, change text where it stands, sign or stamp, drag page numbers and watermarks into place
- **structure** — merge, split, organize (visual reorder/rotate/delete), rotate, crop, resize, repair
- **size & conversion** — compress (real Ghostscript, compiled to WASM), images→pdf, pdf→images, word/excel↔pdf, csv→pdf, create (markdown→pdf), scan (photos → clean document)
- **text** — extract text, OCR (on-device), edit text in place, compare two PDFs
- **privacy & security** — privacy scan (PII detection), redact (find names and numbers, review, black them out; every page becomes a picture in a new file), inspect/strip metadata, encrypt (RC4-128), unlock, fingerprint
- **plumbing** — workflow (chain tools into one pipeline), share (device-to-device over WebRTC: the file passes no server, only the devices' addresses are looked up through Google's STUN)

Notable: compression is **actual Ghostscript** running as WASM in a worker, not a re-encode hack — typically ~90% off an image-heavy scan. The privacy scanner is India-aware (Aadhaar, PAN, GST, IFSC) alongside Luhn-validated cards and context-gated bank accounts.

On an iPhone, iPad or Mac it needs Safari 16.4 or newer.

The web tools share one workspace: the file stays open while you switch tools, each result feeds the next step, and every step can be undone.

## The CLI

```bash
cd cli && bun install && bun link   # `pulp` is now on PATH
pulp --help
```

```bash
pulp inspect report.pdf                    # pages, metadata, encryption, forms
pulp text report.pdf                       # extract the text layer
pulp scan report.pdf --json | jq           # PII, metadata leaks, hidden text
pulp compress big.pdf --target 5MB         # shrink until it fits
pulp merge a.pdf b.pdf -o out.pdf
pulp redact report.pdf --match "4111 1111 1111 1111"
pulp ocr scan.pdf -o scan.txt
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"
```

Built on the **fleet template** — Bun + TypeScript, no build step, with a hard split between a silent `core.ts` (bytes in, data out; never prints) and a presentation-only `cli.ts`. That split is what lets the same engine serve a terminal, an agent, or some future frontend without forking logic.

It's designed to be **agent-legible**: `--help` is the entire contract, read commands speak `--json`, stdout stays clean so pipes work, and write commands print the absolute path they wrote. `bun build --compile` produces a single standalone binary (Bun runtime embedded), so a target machine needs neither Bun nor `node_modules`.

`skills/pulp/SKILL.md` is the agent-facing doc — the versioned source of truth that machine installs symlink or copy from.

## Licensing

Compression is backed by a Ghostscript WASM build, which is AGPL-licensed. Text editing in the browser uses a WASM build of [reader-ops](https://github.com/anomalyco/darkline) (MIT or Apache-2.0, © 2026 Anomaly); its notices are in `engine/` and at `/licences`. The RC4-128 PDF encryption handler and the PII scanner are hand-written TypeScript.

## Limits

Worth knowing before you trust it with something important:

- **`encrypt` is RC4-128** (the PDF spec's standard r3 handler). It deters casual opening; it is not protection against a determined attacker.
- **Three CLI commands need local executables:** `compress` needs Ghostscript, `ocr` needs Tesseract, and `word-to-pdf` needs LibreOffice. Every other command ships in the Bun package/binary.
- **`pulp edit-text` (CLI) is an overlay edit**: it covers the old words with white, so they stay in the file. The web tool changes the text itself and only falls back to an overlay, with a note, when it can't.
- **`redact` removes what is under a box.** The web tool and the CLI turn every page into a picture with the boxes in it, and check that the new file holds nothing else. Its text can't be selected afterwards. Words beside a box keep their places, so the gap still tells roughly how long the covered words are.
- **`share` stays web-only** because it is an interactive WebRTC session between two people, not a file transformation.

## Layout

```
app/            33 tool pages (thin — one server component each)
components/     the workspace (Desk, Workspace, Pages) and the tool UIs
lib/            THE ENGINE — ops, PII scanner, encryption, pdf plumbing
cli/            headless frontend over lib/ (Bun; see cli/README.md)
skills/         agent-facing skill doc
specs/          design docs
public/         gs-worker.wasm (Ghostscript), pdf.js worker
```

Deployed on Vercel, git-connected: push to `main` and `pulp.subintern.com` updates. Agent instructions: [`AGENTS.md`](AGENTS.md).
