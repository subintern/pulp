# The text engine

`public/pdf-text/` holds a WebAssembly build of [reader-ops](https://github.com/anomalyco/darkline)
(MIT or Apache-2.0, Copyright (c) 2026 Anomaly), pinned to commit
`0f479720ffbe32039a055c2c94c9f0a32ace676d`, behind the small wrapper in `src/lib.rs`. It changes the
real text of a PDF in its own font. Only "Change the text" loads it.

- `build.sh` rebuilds it (Linux, about two minutes) and refreshes the licence files.
- `worker.js` runs it in the browser. `lib/pdf-text.ts` calls the worker.
- `crates.txt` lists every crate in the build with its licence. All are permissive; where a crate
  offers a choice, pulp takes the permissive one (self_cell: Apache-2.0).
- When it refuses a file, pulp falls back to its older way, covering text with white, and tells the
  visitor.

Size: 7.5 MB unpacked, 2.7 MB with gzip, 2.0 MB with brotli. The look-alike fonts in `faces/` (1.6 MB)
are fetched only when an edit needs a letter the file's own font lacks.

## Comparison with the older way (2026-12-24)

| File | Change a line |
|---|---|
| Quartz form, embedded TrueType subset | only that line changed; 3 missing letters from Liberation Sans |
| ReportLab, Georgia subset | only that line changed, own font |
| Chrome print, one run per letter, table | only that cell changed; 1 letter from Liberation Sans |
| Two columns, Hindi and Telugu, Noto Sans | Latin lines work. Hindi and Telugu lines refused: the font does not say which letters its glyphs are |
| Microsoft Word 365 export (pdf.js test file) | only that line changed; formula untouched |
| Letter no font has (漢) | refused, says which letter |
| Password | refused, says why |
| Broken cross-reference table | reads it |

The older way leaves the old words in the file under a white box.
