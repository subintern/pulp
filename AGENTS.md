# pulp — agent instructions

Client-side PDF toolkit (subintern's take on ihatepdf.cv, built as an agent
capability demo). Read `specs/00-overview.md` first.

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

## deploy

Not deployed yet. When it goes live: Vercel under `subinterns-projects`,
`pulp.subintern.com`, CNAME → `cname.vercel-dns.com` DNS-only (grey cloud) —
same pattern as resume/subtext.
