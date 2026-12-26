# pulp-cli

pulp's PDF engine as a shell command — the same ops that run at [pulp.subintern.com](https://pulp.subintern.com), driven from a terminal or by an agent with a bash tool.

```bash
cd cli && bun install && bun link   # `pulp` is now on PATH
pulp --help                        # the whole contract
```

## Commands

**read** — all take `--json`:

```bash
pulp inspect report.pdf            # pages, sizes, metadata, encrypted?, has-form?, has-text?
pulp text report.pdf [--page 3]    # extract the text layer
pulp scan report.pdf               # PII, metadata leaks, text too small to see
pulp compare old.pdf new.pdf        # sentence-level text diff
pulp fingerprint any-file          # SHA-256 + SHA-1
pulp ocr scan.pdf [-o scan.txt]     # scanned pages → text (needs tesseract)
pulp ocr scan.pdf --max-parallel 4  # override the default two workers
```

**write** — output defaults to `<name>-<command>.pdf`, override with `-o`. A file that is already there is replaced only when you name it with `-o` or add `--force`:

```bash
pulp merge a.pdf b.pdf -o out.pdf
pulp split in.pdf --ranges "1-3,7" --out-dir parts/   # no --ranges = one file per page
pulp pages in.pdf --select "3,1,2" [--drop]           # keep+reorder, or drop
pulp compress big.pdf --level heavy                   # light | medium | heavy
pulp compress big.pdf --target 5MB                    # shrink until it fits
pulp rotate · crop · watermark · page-numbers · header-footer
pulp flatten · strip-metadata · resize-a4
pulp repair broken.pdf
pulp images-to-pdf a.jpg b.png
pulp pdf-to-images in.pdf --dpi 300 --out-dir pages/
pulp scan-images photo1.jpg photo2.jpg --preset enhance
pulp invert in.pdf [--grayscale]
pulp redact in.pdf --match "account number" --ignore-case  # redact defaults to blacked-out.pdf
pulp redact in.pdf --box "1:0.1,0.2,0.3,0.05"
pulp unlock locked.pdf --password hunter2
pulp encrypt in.pdf --password hunter2
printf '%s' "$PW" | pulp encrypt in.pdf --password-stdin   # not in the shell history or `ps`
pulp create notes.md [--theme dark]
pulp csv table.csv -o table.pdf
pulp excel-to-pdf workbook.xlsx [--sheet Data]
pulp pdf-to-excel table.pdf
pulp pdf-to-word report.pdf
pulp word-to-pdf report.docx        # needs LibreOffice
pulp edit-text in.pdf --replace "old=new"
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"
```

## Design

Built on the **fleet template**: Bun + TypeScript, no build step (`bin` points straight at `src/cli.ts`), and a hard split between layers:

- **`src/core.ts`** — the engine facade. Bytes in, data out. **Never prints or exits**; system adapters may use isolated temporary files.
- **`src/cli.ts`** — presentation only. Parses flags, formats output, writes files.
- **`src/pdf-runtime.ts`** — one quiet headless pdf.js runtime for extraction and rendering.
- **`src/document-ops.ts`** — repair, compare, fingerprint, create, office conversion, and text editing.
- **`src/raster-ops.ts`** — native-canvas render, scan, invert, unlock, redaction, and OCR adapters.

That split is the whole point: a different frontend can sit on the same core without forking logic.

## Relationship to the web app

The ops are **imported from `../lib/`, not copied** — `lib/ops.ts` was already written as bytes-in → bytes-out with no React and no DOM, so it runs unchanged under Bun. The PII ruleset (`lib/scanner.ts`) and the compression ladder (`lib/ops.ts`) are likewise imported, so the CLI and the website can't drift on what an op does, what counts as PII, or how hard `--target` squeezes.

Browser-only runtime primitives are adapted without changing the operation's semantics:

| | web | cli |
|---|---|---|
| **compress** | Ghostscript compiled to WASM, driven through a Web Worker | the system `gs` binary as a subprocess |
| **text/rendering** | `pdfjs-dist` with a browser worker and DOM canvas | `pdfjs-dist/legacy` + `@napi-rs/canvas` |
| **OCR** | Tesseract.js loaded in-browser | local `tesseract` executable |
| **Word → PDF** | docx-preview + browser layout | local LibreOffice (`soffice`) |

Install optional command dependencies with `brew install ghostscript tesseract` and the LibreOffice app on macOS (or the equivalent packages on Linux). Commands that do not use them remain self-contained.

## Bounded concurrency

The CLI uses a local indexed worker pool with two workers by default. Pass `--max-parallel N` to
change the bound for one command. The pool preserves input and page order in returned values,
written filenames, and stdout announcements.

Pulp runs independent PDF loads, split jobs, page extraction, page rendering and encoding, OCR,
image decoding, input reads, and multi-output writes through this pool. OCR uses asynchronous
`Bun.spawn`, so one Tesseract process does not block the Bun event loop while another page runs.
The runtime warms `@napi-rs/canvas` and pdf.js before it starts page workers.

Pulp keeps every mutation of one shared `PDFDocument` serial. Workers prepare ordered page buffers
or independently owned documents. The main task embeds and adds pages afterward. Workflow steps
stay serial because each step consumes the previous step's bytes. The target compression ladder
also stays serial because each rung decides whether the next rung should run.

## Agent notes

- `--help` is the entire contract. There's no MCP server; an agent just runs `pulp <cmd>`.
- `--max-parallel N` changes the bounded worker count from its default of 2. Keep the default for large pages unless memory headroom is known.
- **stdout stays clean** — progress and diagnostics go to stderr, so `pulp text x.pdf > out.txt` and `pulp scan x.pdf --json | jq` both do the obvious thing. (pdfjs's missing-canvas warnings would otherwise land on stdout and corrupt the JSON; `core.ts` diverts them.)
- Write commands print the absolute path they wrote.
- `--target` is **best-effort**: it walks a 6-rung ladder and, if nothing fits, writes the smallest result it managed and prints `target not reached` on stderr (exit 0). Each rung is a full Ghostscript pass (~20s on a 10MB scan), so a miss can take a couple of minutes.
- `compress` **never returns a bigger file** — on an already-compressed PDF it keeps the original and says so.

## The skill

The agent-facing skill doc is **`skills/pulp/SKILL.md` in this repo** — that's the source
of truth. Machine installs point at it rather than holding their own copy:

```bash
# local (Mac): symlink, so edits can't drift from what's committed
ln -sfn "$PWD/skills/pulp" ~/.agents/skills/pulp        # ~/.claude/skills/pulp → ~/.agents/skills/pulp

# remote (server-pc, for the openclaw/ace agent): copy, since it's another box
fleet cp skills/pulp/SKILL.md server-pc:/home/cheaty/.openclaw/skills/pulp/SKILL.md
```

Keep it honest about the gaps below — an agent that thinks `pulp ocr` exists will improvise
something worse.

## Standalone binary

The checked-in compile wrapper produces a single executable with Bun, dependencies, and the platform canvas binding embedded:

```bash
bun run compile dist/pulp
fleet cp dist/pulp server-pc:/tmp/pulp && \
  fleet exec server-pc 'install -m 0755 /tmp/pulp ~/.local/bin/pulp'
```

Build on the target OS/architecture so the correct native canvas binding is installed. `dist/` is gitignored. The wrapper also ad-hoc signs macOS artifacts; raw `bun build --compile` leaves the native binding out and can produce an invalid Mach-O signature.

## Parity

The CLI has headless equivalents for 31 of the web app's 32 tools. `pages` covers visual organize; `edit-text` uses search/replacement; `redact` accepts text matches or normalized boxes. `share` is intentionally web-only because a WebRTC session between two interactive humans has no meaningful single-process CLI form.

Spaced or hyphenated payment-card numbers are Luhn-validated correctly and no longer fall through as Aadhaar findings. A `scan` finding can be passed directly to `redact --match`.
