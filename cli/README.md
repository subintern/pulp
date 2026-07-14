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
pulp scan report.pdf               # PII, metadata leaks, invisible text layers
```

**write** — output defaults to `<name>-<command>.pdf`, override with `-o`:

```bash
pulp merge a.pdf b.pdf -o out.pdf
pulp split in.pdf --ranges "1-3,7" --out-dir parts/   # no --ranges = one file per page
pulp pages in.pdf --select "3,1,2" [--drop]           # keep+reorder, or drop
pulp compress big.pdf --level heavy                   # light | medium | heavy
pulp compress big.pdf --target 5MB                    # shrink until it fits
pulp rotate · crop · watermark · page-numbers · header-footer
pulp flatten · strip-metadata · resize-a4
pulp encrypt in.pdf --password hunter2
pulp csv table.csv -o table.pdf
pulp workflow in.pdf --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"
```

## Design

Built on the **fleet template**: Bun + TypeScript, no build step (`bin` points straight at `src/cli.ts`), and a hard split between layers:

- **`src/core.ts`** — the engine. Bytes in, data out. **Never prints, never exits, never touches the filesystem.**
- **`src/cli.ts`** — presentation only. Parses flags, formats output, writes files.

That split is the whole point: a different frontend can sit on the same core without forking logic.

## Relationship to the web app

The ops are **imported from `../lib/`, not copied** — `lib/ops.ts` was already written as bytes-in → bytes-out with no React and no DOM, so it runs unchanged under Bun. The PII ruleset (`lib/scanner.ts`) and the compression ladder (`lib/ops.ts`) are likewise imported, so the CLI and the website can't drift on what an op does, what counts as PII, or how hard `--target` squeezes.

Two things could not cross the runtime boundary and are re-implemented in `core.ts`:

| | web | cli |
|---|---|---|
| **compress** | Ghostscript compiled to WASM, driven through a Web Worker | the system `gs` binary as a subprocess |
| **text extraction** | `pdfjs-dist` with a browser worker | `pdfjs-dist/legacy` in-process (no canvas needed — we only read text) |

Compress therefore needs Ghostscript (`brew install ghostscript` / `pacman -S ghostscript`). Everything else is pure JS with no system dependencies.

## Agent notes

- `--help` is the entire contract. There's no MCP server; an agent just runs `pulp <cmd>`.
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

`bun build --compile` produces a single executable with the Bun runtime embedded (~100MB), so target machines need neither Bun nor `node_modules`:

```bash
bun build --compile --target=bun-linux-x64 src/cli.ts --outfile dist/pulp-linux-x64
fleet cp dist/pulp-linux-x64 server-pc:/tmp/pulp && \
  fleet exec server-pc 'install -m 0755 /tmp/pulp ~/.local/bin/pulp'
```

`dist/` is gitignored. Note the static `import("pdfjs-dist/legacy/build/pdf.worker.mjs")` in `core.ts` is **load-bearing for the compiled binary** — without it pdfjs tries to resolve its worker at runtime, which doesn't exist inside the single-file bundle, and `text`/`scan` die with "Setting up fake worker failed."

## Not ported

`share` (WebRTC peer-to-peer — meaningless without two humans), the office converters (word/excel↔pdf), and the interactive editing surfaces (drag-to-reorder, click-to-redact). The canvas-backed ops — `pdf-to-images`, `ocr`, `invert`, raster redaction — are portable but need `@napi-rs/canvas` wired in first.

**Known gap:** `scan` detects PII but nothing in the CLI removes it — there's no `redact` yet. **Known bug (shared with the website):** the credit-card regex only matches contiguous digits, so `4111 1111 1111 1111` is missed as a card *and* misreported as a CRITICAL Aadhaar number.
