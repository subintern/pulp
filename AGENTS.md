# pulp — agent instructions

Client-side PDF toolkit — every operation runs in the visitor's browser, no
uploads. Read `specs/00-overview.md` first.

## stack

- Next.js 16 + React 19 + Tailwind v4, same as `subintern-www`. Design tokens, `.btn`,
  `.card`, `.chip`, `[data-tint]`, `.dither` (`app/globals.css`), the bots
  (`components/Bot.tsx`, `bot.module.css`, `BotEyes.tsx`) and `ThemeToggle` are copied from
  there. Change them there first, then re-sync; never draw a bot by hand. pulp's own styles
  start at the "pulp" banner in `globals.css`.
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
- pdf.js and pdf-lib load only after a file arrives (`import()` in `lib/pdf.ts`, `Desk`,
  `Pages`; tool pages are separate route chunks). The front page ships neither. Only the installed
  app fetches everything ahead (`stock()` in `public/sw.js`), so that it works offline.
- Copy is plain and short: say what a person gets, not which engine does it. Keep a precise
  fact only where it changes a decision (the encryption strength, dpi, "text becomes a picture").

## how the web app works

One workspace, not a page per tool. `components/Desk.tsx` sits in the root layout and holds the
open files as tabs, each with its own way back, and the last result, so client navigation between
tools keeps the document.

- `lib/tools.ts`: the registry. Name, group, icon, accepted file kinds, search words and page
  metadata for every tool, plus the "pulp can't do that" answers. A new tool starts here.
- `app/<slug>/page.tsx` is a thin server component. The tool in `components/tools/` wraps its UI
  in `<Workspace slug>` (asks for a file, handles wrong, locked and damaged files, shows the
  result) and returns a `<Layout stage act>`: pages on the left, one panel on the right, one
  main button (`<Act>`) that turns into progress with Cancel.
- Finishing: `desk.commit(file, …)` when the PDF changed (it becomes the open file and can be
  undone), `desk.finish({ output })` when the result is something else (text, Word, ZIP).
  Tools never download by themselves; the visitor presses Save.
- `desk.pending`: a tool with unapplied page changes registers how to keep them, so switching
  tools or pressing Save applies them. It returns `false` when it stopped or when its result says
  something the visitor has to read first (the pages became pictures): then nothing is saved and
  nobody moves on.
- The page is where people work: `components/Reader.tsx` has find, the selectable text layer with
  its Copy, Change and Black out bar, the dark view and the touch magnifier; `Movable.tsx` is
  anything you drag on a page. `desk.intent` hands a picked place to the next tool.
- `lib/text.ts`: where the words are on a page. Find, redaction and text editing use it.
  Boxes that black words out come from `exactWords()`, not from the estimate `pageWords()` starts with.
- Redaction makes every page a picture in a new file (`RedactTool.tsx`). Do not go back to cutting
  words out of the PDF: fonts, letter spacing, patterns and properties kept giving them away.
  `lib/marks.ts` has the boxes, the same on screen and in the picture. `lib/picture-pdf.ts` writes the
  file and reads its raw bytes back with a whitelist: anything but pages and their pictures, and there
  is no file. Keep writer and check apart; `cli/src/blackout.test.ts` runs both.
- Marks belong to the file, not to the open tool: while a file has some (`isMarked()` in `Desk.tsx`),
  Save does not write it and no other tool opens it.
- `lib/engine.ts` calls `lib/engine.worker.ts` (pdf-lib work) and Ghostscript. Aborting the signal
  ends the worker. Throw `Say` for a message already written for the visitor; `explain()`
  translates everything else (both in `lib/say.ts`).
- `lib/pdf-text.ts` calls the text engine (`public/pdf-text/`, built by `engine/build.sh`, see
  `engine/README.md`). Only "Change the text" loads it. When it refuses a file the tool falls back to
  covering the words, and says so.
  `/licences` credits everything; add new dependencies there.
- `lib/doc.ts`: one open pdf.js document per file and a cache of drawn pages, shared by all tools.
- `lib/files.ts` `suggest()`: which next steps a file gets.
- `lib/keep.ts`: a reload of the same tab, or a move to another tool that became a full page load
  (no connection, new version), finds the files again. The copy in IndexedDB is encrypted
  with a key in sessionStorage, so it is unreadable once the tab is closed. The text typed into
  "Write a new PDF" is in sessionStorage itself.
- `public/` files have no hash in their names: raise `VERSION` in `public/sw.js` when one changes.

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
