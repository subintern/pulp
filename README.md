# pulp

**Paper, pulped.** A PDF toolkit that runs entirely on your machine — 32 tools in the browser at **[pulp.subintern.com](https://pulp.subintern.com)**, and the same engine as a CLI your shell (or your agent) can drive.

The one claim the whole project is built around: **no file bytes ever leave the device.** No upload, no API route that accepts a file, no telemetry on file contents. Everything below happens in your browser tab or on your own machine.

## Two surfaces, one engine

|  | what it is |
|---|---|
| **web** (`app/`, `components/`) | 32 tools at [pulp.subintern.com](https://pulp.subintern.com). Next.js 16, installable as a PWA, works offline. |
| **cli** (`cli/`) | The same ops as a shell command. Built for humans *and* for agents with a bash tool. See [`cli/README.md`](cli/README.md). |

The ops themselves live in **`lib/`** — written as `bytes in → bytes out`, with no React and no DOM, precisely so both surfaces can import them. The CLI doesn't reimplement anything: fix an op or the PII ruleset once, and both the website and the CLI get it. Only two things genuinely couldn't cross the runtime boundary (compress, and text extraction), and they're adapted in `cli/src/core.ts`.

## The web app

```bash
npm install        # postinstall copies the pdf.js worker into public/
npm run dev
```

32 tools, grouped roughly as:

- **structure** — merge, split, organize (visual reorder/rotate/delete), rotate, crop, resize, repair
- **size & conversion** — compress (real Ghostscript, compiled to WASM), images→pdf, pdf→images, word/excel↔pdf, csv→pdf, create (markdown→pdf), scan (photos → clean document)
- **text** — extract text, OCR (on-device), edit text in place, compare two PDFs
- **privacy & security** — privacy scan (PII detection), redact (permanent, not just black rectangles), inspect/strip metadata, encrypt (RC4-128), unlock, fingerprint
- **plumbing** — workflow (chain tools into one pipeline), share (device-to-device over WebRTC, no server)

Notable: compression is **actual Ghostscript** running as WASM in a worker, not a re-encode hack — typically ~90% off an image-heavy scan. The privacy scanner is India-aware (Aadhaar, PAN, GST, IFSC) alongside Luhn-validated cards and context-gated bank accounts.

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
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"
```

Built on the **fleet template** — Bun + TypeScript, no build step, with a hard split between a silent `core.ts` (bytes in, data out; never prints) and a presentation-only `cli.ts`. That split is what lets the same engine serve a terminal, an agent, or some future frontend without forking logic.

It's designed to be **agent-legible**: `--help` is the entire contract, read commands speak `--json`, stdout stays clean so pipes work, and write commands print the absolute path they wrote. `bun build --compile` produces a single standalone binary (Bun runtime embedded), so a target machine needs neither Bun nor `node_modules`.

`skills/pulp/SKILL.md` is the agent-facing doc — the versioned source of truth that machine installs symlink or copy from.

## Origin

ihatepdf.cv, reverse-engineered from its shipped Vite bundles and re-expressed on the subintern stack — built as a demonstration of what an agent can rebuild from a compiled artifact. The Ghostscript WASM build is AGPL; the RC4-128 PDF encryption handler and the PII scanner were hand-ported to TypeScript.

## Known gaps

Worth knowing before you trust it with something important:

- **The CLI can detect PII but not remove it.** There's no `redact` in the CLI yet, so `pulp scan` will find an Aadhaar number and leave you with no next move. The web app has redaction; the CLI doesn't.
- **A credit-card number written with spaces** (`4111 1111 1111 1111`) is missed as a card *and* misreported as a CRITICAL Aadhaar number — the card regex only matches contiguous digits, and the Aadhaar pattern eats the first 12. Affects both surfaces.
- **`encrypt` is RC4-128** (the PDF spec's standard r3 handler). It deters casual opening; it is not protection against a determined attacker.
- **No OCR in the CLI** — the canvas-backed ops (`ocr`, `pdf-to-images`, `invert`, raster redaction) are web-only until `@napi-rs/canvas` is wired in.

## Layout

```
app/            32 tool pages (thin — one server component each)
components/     the tool UIs
lib/            THE ENGINE — ops, PII scanner, encryption, pdf plumbing
cli/            headless frontend over lib/ (Bun; see cli/README.md)
skills/         agent-facing skill doc
specs/          design docs
public/         gs-worker.wasm (Ghostscript), pdf.js worker
```

Deployed on Vercel, git-connected: push to `main` and `pulp.subintern.com` updates. Agent instructions: [`AGENTS.md`](AGENTS.md).
