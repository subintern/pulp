# pulp — agent instructions

Client-side PDF toolkit — every operation runs in the visitor's browser, no
uploads. Read `specs/00-overview.md` first.

## stack

- Next.js 16 + React 19 + Tailwind v4, same as `www/`. Design tokens
  (`app/globals.css`, theme components, fonts) are copied from `www/` — www
  stays canonical; re-sync from there, don't fork the token system.
- `pdf-lib` (document surgery) + `pdfjs-dist` (render / text extraction), both
  npm deps. The pdf.js worker is copied to `public/pdf.worker.min.mjs` by the
  `postinstall` script — if rendering silently hangs, check that file exists
  and matches the installed `pdfjs-dist` version.

## hard rules

- **No file bytes ever leave the browser.** No API routes that accept files,
  no telemetry on file contents. This is the product's one claim.
  (The `cli/` runs locally on the user's machine, so it keeps the *spirit* —
  nothing is uploaded — but it does touch bytes outside a browser. Don't let
  that leak back into the web app.)
- One tool = one client component in `components/tools/` + one thin
  `app/<tool>/page.tsx` (server component with metadata). Shared plumbing goes
  in `lib/pdf.ts`, `components/Dropzone.tsx`, `components/ToolShell.tsx`.
- pdf.js and pdf-lib are loaded via dynamic `import()` inside tool components
  so the landing page ships none of it.

## dev

```bash
cd pulp
npm install         # postinstall copies the pdf.js worker into public/
npm run dev
npm run typecheck && npm run build   # gate before committing
```

## cli (`cli/`)

A headless frontend over the *same* engine — see `cli/README.md`. Bun + TypeScript,
no build step, built on the fleet template (`core.ts` = silent engine, `cli.ts` =
presentation). It **imports `lib/ops.ts` and `lib/scanner.ts` directly**, so a fix to
an op or the PII ruleset lands on both surfaces at once.

- **Keep shared logic in `lib/`, not in a component.** The compression ladder used to
  live inside `CompressTool.tsx`; it moved to `lib/ops.ts` (`TARGET_LADDER`) precisely
  so `pulp compress --target` couldn't drift from the web tool. Do the same for anything
  else both surfaces need.
- `cli/` is excluded from the web `tsconfig.json` (it's Bun code) — typecheck it with
  `cd cli && bunx tsrs --noEmit`.
- Runtime adapters live under `cli/src/`: `pdf-runtime.ts` owns headless pdf.js,
  `document-ops.ts` owns portable/office operations, and `raster-ops.ts` owns the
  `@napi-rs/canvas` equivalents of browser-canvas tools.
- Three commands intentionally use local system binaries: compress (`gs`), OCR
  (`tesseract`), and Word→PDF (`soffice`). Keep their errors precise and keep stdout
  clean.
- The CLI vendors official SheetJS `0.20.3` under `cli/vendor/`; do not replace it
  with npm's stale `xlsx@0.18.5` package. The web loader uses the matching official
  `cdn.sheetjs.com` build.
- Standalone builds must use `cd cli && bun run compile`, not a raw `bun build
  --compile`: the wrapper directly embeds the platform canvas binding and signs the
  resulting Mach-O on macOS.

## deploy

**Live at `pulp.subintern.com`** — Vercel under `subinterns-projects`, git-connected,
push to `main` auto-deploys. CNAME → `cname.vercel-dns.com`, DNS-only (grey cloud) —
same pattern as resume/subtext. The `cli/` is not part of the Vercel build.
