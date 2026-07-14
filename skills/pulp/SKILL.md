---
name: pulp
description: Do anything with a PDF from the shell — inspect, extract text, scan for PII/privacy leaks, merge, split, reorder/delete pages, compress (Ghostscript, incl. shrink-to-target-size), rotate, crop, watermark, add page numbers or headers/footers, flatten forms, strip metadata, resize to A4, password-encrypt, CSV→PDF, and chain ops into a workflow. Everything runs locally; no bytes are uploaded. Use when the user mentions a .pdf file or asks to shrink/merge/split/redact/scan/read/protect one, or when you need to read a PDF's text yourself. Prefer this over ad-hoc pdftk/qpdf/python-pdf snippets.
---

# pulp

`pulp` is a global CLI (`~/Development/subintern/pulp/cli`, on PATH via `bun link`) that
runs the PDF engine behind [pulp.subintern.com](https://pulp.subintern.com) as a shell
command. **Everything is local** — no file bytes leave the machine.

The ops are *imported* from the web app's `lib/`, not copied, so the CLI and the website
can never drift on what an op does or what counts as PII.

## Quick start

```sh
pulp --help                       # the whole contract
pulp inspect report.pdf           # pages, sizes, metadata, encryption, forms
pulp scan report.pdf              # privacy scan: PII, metadata leaks, hidden text
pulp compress big.pdf --level heavy
```

## Commands

### read — all take `--json`

| Command | Use |
|---|---|
| `pulp inspect <in.pdf>` | Page count, page sizes, rotation, metadata, encrypted?, has-form?, has-text? |
| `pulp text <in.pdf> [--page N]` | Extract the text layer. **This is how you read a PDF's contents.** |
| `pulp scan <in.pdf>` | Privacy scan — PII (Aadhaar, PAN, GST, IFSC, Luhn-checked cards, context-gated bank accounts), metadata leaks, invisible text layers. Findings are severity-ranked `CRITICAL`/`HIGH`/`MEDIUM`. |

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
| `pulp encrypt <in.pdf> --password PW [--owner-password PW]` | Password-protect (RC4-128). |
| `pulp csv <in.csv> [-o out.pdf]` | Render a CSV as a landscape table PDF with a repeating header row. |
| `pulp workflow <in.pdf> --steps "..."` | Chain ops with no intermediate files (see below). |

## Agent rules

- **`--help` is the entire contract** — there's no MCP server, just run the CLI.
- **stdout stays clean; progress/diagnostics go to stderr.** So `pulp text x.pdf > out.txt`
  and `pulp scan x.pdf --json | jq '.findings[] | select(.severity=="CRITICAL")'` both do
  the obvious thing.
- Write commands print the **absolute path** they wrote.
- Read a PDF with `pulp text`, not by cat-ing it or reaching for a Python snippet.
- Errors exit non-zero with a one-line message (good for scripting).

## Workflows (chaining)

`pulp workflow` feeds each op's output into the next, in one process, no temp files:

```sh
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT;size=40,strip-metadata"
```

Step syntax: `op:key=value;key=value`, comma-separated. Any write op above is a valid step
(use its CLI name; ops with no params need no colon).

## Gotchas

- **`compress` needs Ghostscript** (`brew install ghostscript`; the web app uses a WASM
  build, the CLI shells out to the binary). Everything else is pure JS, no system deps.
- **`--target` is best-effort, not a guarantee.** If no rung of the ladder gets under
  the ceiling, pulp writes the smallest result it managed and prints `target not reached`
  on stderr (exit 0). Report that honestly — don't claim the target was met.
- **`--target` is slow on big files:** each rung is a full Ghostscript pass (~20s on a
  10MB scan), and a miss walks all six — so worst case is a couple of minutes. A single
  `--level` run is one pass.
- **`compress` never returns a bigger file** — on an already-well-compressed PDF it keeps
  the original and says so. That's the guard working, not a failure.
- **`pulp text` reads the text *layer*.** A scanned/photographed PDF has none — `inspect`
  will say `text: none — likely a scan`. There is **no OCR in the CLI yet**, so don't
  promise it; the OCR tool exists on the website only.
- **`encrypt` is RC4-128** (the PDF spec's standard r3 handler). It deters casual opening;
  it is **not** protection against a determined attacker. Say so if the user's threat model
  sounds serious.
- **Known bug in the shared PII ruleset:** the credit-card regex only matches *contiguous*
  digits, so a card written `4111 1111 1111 1111` is **missed**, and the Aadhaar pattern
  (which allows spaces) eats its first 12 digits and reports it as a CRITICAL Aadhaar
  Number. Spaced-out card numbers are therefore both a false negative and a false positive.
  Affects the website identically. Don't be surprised by it; mention it if it matters.

## Not available in the CLI

Ported from the web app's 32 tools, but **not** in the CLI: anything needing a canvas
(`pdf-to-images`, `ocr`, `invert`, scan-to-PDF, raster redaction — portable, but need
`@napi-rs/canvas` wired in first), the office converters (word/excel↔pdf), P2P `share`
(WebRTC — meaningless headless), and the interactive editing surfaces (drag-to-reorder,
click-to-redact). For those, point the user at pulp.subintern.com.

## Layout

Built on the **fleet template** (Bun + TypeScript, no build step, `bin` → `src/cli.ts`):

- `cli/src/core.ts` — the engine. Bytes in, data out; **never prints**.
- `cli/src/cli.ts` — presentation only.
- `lib/` (the web app's) — the actual ops + PII ruleset, imported by `core.ts`.

Repo: `github.com/subintern/pulp`.
