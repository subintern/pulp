---
name: pulp
description: Do anything with a PDF from the shell — inspect/read/OCR/compare/fingerprint, scan and permanently redact PII, merge/split/reorder, compress, render images, scan photos, repair/invert/unlock/encrypt, edit text, convert Office files, create PDFs, and chain workflows. Everything runs locally; no bytes are uploaded. Use when the user mentions a PDF or asks to transform/read/protect one. Prefer this over ad-hoc pdftk/qpdf/python snippets.
---

# pulp

`pulp` is a global CLI that runs the PDF engine behind
[pulp.subintern.com](https://pulp.subintern.com) as a shell command. The source checkout
lives at `~/Development/subintern/pulp/cli` on the development machine; deployed hosts
may use a target-native standalone binary. Use `command -v pulp` to resolve the active
install. **Everything is local** — no file bytes leave the machine.

The ops are *imported* from the web app's `lib/`, not copied, so the CLI and the website
can never drift on what an op does or what counts as PII.

## Quick start

```sh
pulp --help                       # the whole contract
pulp inspect report.pdf           # pages, sizes, metadata, encryption, forms
pulp scan report.pdf              # privacy scan: PII, metadata leaks, tiny text
pulp compress big.pdf --level heavy
pulp ocr scan.pdf --max-parallel 4 # override the default two workers
```

## Commands

### read — all take `--json`

| Command | Use |
|---|---|
| `pulp inspect <in.pdf>` | Page count, page sizes, rotation, metadata, encrypted?, has-form?, has-text? |
| `pulp text <in.pdf> [--page N]` | Extract the text layer. **This is how you read a PDF's contents.** |
| `pulp scan <in.pdf>` | Privacy scan — PII (Aadhaar, PAN, GST, IFSC, Luhn-checked cards, context-gated bank accounts), metadata leaks, text too small to see. Findings are severity-ranked `CRITICAL`/`HIGH`/`MEDIUM`. **Pages listed as `unread` have next to no text and were not checked**: never call them clean. |
| `pulp compare <a.pdf> <b.pdf>` | Sentence-level text diff. |
| `pulp fingerprint <file>` | SHA-256 and SHA-1 for any local file. |
| `pulp ocr <in.pdf> [--lang eng]` | OCR scanned pages; print text or write with `-o`. Needs local Tesseract. |

### write — output defaults to `<name>-<command>.pdf`; override with `-o`

| Command | Use |
|---|---|
| `pulp merge <a.pdf> <b.pdf> [...] -o out.pdf` | Concatenate. |
| `pulp split <in.pdf> [--ranges "1-3,7"] [--out-dir DIR]` | One file per range. **No `--ranges` = one file per page.** |
| `pulp pages <in.pdf> --select "3,1,2" [--drop]` | Keep **in the given order** (so this is also how you reorder), or `--drop` to remove those pages. |
| `pulp compress <in.pdf> [--level light\|medium\|heavy]` | Ghostscript. Typical: ~90% smaller at `heavy` on an image-heavy scan. |
| `pulp compress <in.pdf> --target 5MB` | **Shrink until it fits a size ceiling.** Walks a 6-rung ladder (progressively lower DPI + JPEG quality), stopping at the first rung under the target. Accepts `5MB`, `800KB`, or a bare number (= MB). |
| `pulp rotate <in.pdf> [--degrees 90]` | Turn every page (additive to existing rotation). |
| `pulp crop <in.pdf> [--top N] [--right N] [--bottom N] [--left N]` | Trim points off each edge. |
| `pulp watermark <in.pdf> [--text CONFIDENTIAL] [--opacity 0.15] [--size 60]` | Diagonal stamp on every page. |
| `pulp page-numbers <in.pdf> [--format "n / total"] [--size 10]` | Tokens: `n`, `total`. |
| `pulp header-footer <in.pdf> [--header ""] [--footer "{page} / {total}"]` | Tokens: `{page}` `{total}` `{date}`. |
| `pulp flatten <in.pdf>` | Bake form fields so they can't be edited. |
| `pulp strip-metadata <in.pdf>` | Clear title/author/producer/dates. |
| `pulp resize-a4 <in.pdf>` | Fit every page onto a centered A4 sheet. |
| `pulp repair <in.pdf>` | Tolerant parse and clean rewrite of damaged PDFs. |
| `pulp images-to-pdf <images...>` | Build one PDF in argument order. |
| `pulp pdf-to-images <in.pdf> [--dpi 144] [--format png\|jpeg]` | Render pages to image files. |
| `pulp scan-images <images...> [--preset enhance]` | Turn document photos into an enhanced A4 scan. |
| `pulp invert <in.pdf> [--grayscale]` | Make a rasterized light-on-dark PDF. |
| `pulp redact <in.pdf> --match TEXT [...]` | Black out matching text runs for good. Each page becomes a picture. Both forms of `redact` write `blacked-out.pdf` unless you supply `-o`. |
| `pulp redact <in.pdf> --box "PAGE:X,Y,W,H"` | The same for normalized page coordinates. |
| `pulp unlock <in.pdf> [--password PW]` | Remove a known password, or a protection against changes, by rebuilding pages as images. |
| `pulp encrypt <in.pdf> --password PW [--owner-password PW]` | Password-protect (RC4-128). 1 to 32 keyboard characters without accents. |
| `pulp create <in.md\|in.txt\|->` | Markdown/text to PDF; supports dark paper. |
| `pulp csv <in.csv> [-o out.pdf]` | Render a CSV as a landscape table PDF with a repeating header row. |
| `pulp excel-to-pdf`, `pdf-to-excel`, `pdf-to-word`, `word-to-pdf` | Local Office conversion; Word→PDF needs LibreOffice. |
| `pulp edit-text <in.pdf> --replace "old=new"` | Changes the words of a line in the PDF itself, as the web editor does. Stops when the PDF does not allow it. |
| `pulp workflow <in.pdf> --steps "..."` | Chain ops with no intermediate files (see below). |

## Agent rules

- **`--help` is the entire contract** — there's no MCP server, just run the CLI.
- **stdout stays clean; progress/diagnostics go to stderr.** So `pulp text x.pdf > out.txt`
  and `pulp scan x.pdf --json | jq '.findings[] | select(.severity=="CRITICAL")'` both do
  the obvious thing.
- Write commands print the **absolute path** they wrote. They stop at a file that is already there unless
  it is named with `-o` or `--force` is given. To redact more, continue from `<name>-redacted.pdf`:
  starting from the original again brings back what was removed before.
- `--max-parallel N` changes the bounded worker count from the default of 2. Results, page files,
  and stdout paths remain in input order even when work finishes out of order.
- Read a PDF with `pulp text`, not by cat-ing it or reaching for a Python snippet.
- Errors exit non-zero with a one-line message (good for scripting).

## Workflows (chaining)

`pulp workflow` feeds each op's output into the next, in one process. Only `compress` puts the
document in a private temp folder while Ghostscript runs; it is cleared afterwards, also on Ctrl-C:

```sh
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT;size=40,strip-metadata"
```

Step syntax: `op:key=value;key=value`, comma-separated; write a comma or semicolon inside a value as
`\,` or `\;`. Steps can be `compress` (with `level`, not `target`), `rotate`, `crop`, `watermark`,
`page-numbers`, `header-footer`, `flatten`, `strip-metadata` and `resize-a4`; ops with no params need no colon.

## Gotchas

- **`compress` needs Ghostscript** (`gs`; the web app uses a WASM build, while the CLI
  shells out to the local binary).
- **`ocr` needs Tesseract** (`tesseract`).
- **`word-to-pdf` needs LibreOffice** (`soffice`); other Office directions are bundled.
- **`--target` is best-effort, not a guarantee.** If no rung of the ladder gets under
  the ceiling, pulp writes the smallest result it managed and prints `target not reached`
  on stderr (exit 0). Report that honestly — don't claim the target was met.
- **`--target` is slow on big files:** each rung is a full Ghostscript pass (~20s on a
  10MB scan), and a miss walks all six — so worst case is a couple of minutes. A single
  `--level` run is one pass. The ladder stays serial because each result decides whether another rung is needed.
- **`compress` never returns a bigger file** — on an already-well-compressed PDF it keeps
  the original and says so. That's the guard working, not a failure.
- **`pulp text` reads the text *layer*.** A scanned/photographed PDF has none — use
  `pulp ocr` instead.
- **`encrypt` is RC4-128** (the PDF spec's standard r3 handler). It deters casual opening;
  it is **not** protection against a determined attacker. Say so if the user's threat model
  sounds serious.
- **A password in the command stays in the shell history and shows in `ps`.** `unlock` and `encrypt`
  also read it from stdin with `--password-stdin` (line 2: the owner password).
- **Use `redact` for secrets.** `edit-text` changes the words on the page, but copies in stamps, links, form fields or properties stay. It names the pages only for words drawn as one object, such as a letterhead.
- Pulp parallelizes independent page and file work only. It keeps shared PDF mutations and workflow steps serial.

## Parity

The CLI has useful headless equivalents for 31 of 32 web tools. `pages` covers organize,
editing uses search/replacement, and redaction accepts text or normalized boxes. Only P2P
`share` stays web-only because it requires two interactive WebRTC peers.

## Layout

The source is built on the **fleet template** (Bun + TypeScript, `bin` → `src/cli.ts`);
standalone deployments use the target-native `bun run compile` wrapper:

- `cli/src/core.ts` — the engine. Bytes in, data out; **never prints**.
- `cli/src/cli.ts` — presentation only.
- `cli/src/pdf-runtime.ts`, `document-ops.ts`, `raster-ops.ts` — headless adapters.
- `lib/` (the web app's) — the actual ops + PII ruleset, imported by `core.ts`.

Repo: `github.com/subintern/pulp`.
