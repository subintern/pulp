#!/usr/bin/env bun
/**
 * pulp — the PDF toolkit from pulp.subintern.com, as a shell command.
 *
 * Every op runs locally; no bytes leave the machine (same promise as the web
 * app, different runtime). Built to be driven by a human OR by an agent with a
 * bash tool: `pulp --help` is the whole contract, every read command speaks
 * `--json`, and every write command prints the path it wrote.
 *
 * This file is presentation only. All real work lives in `core.ts`.
 */
import { basename, extname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { constants } from "node:os";
import {
  comparePdfs, compress, compressToTarget, createPdf, csvToPdf, editPdfText, encrypt,
  excelToPdf, extractText, fingerprint, imagesToPdf, inspect, invertPdf, isLocked, merge, ocrPdf,
  opInfo, pages, parseSize, pdfToExcel, pdfToImages, pdfToWord, redactPdf, repairPdf, runOp,
  runWorkflow, scan, scanImagesToPdf, split, unlockPdf, wordToPdf, MissingGhostscript,
  MissingLibreOffice, MissingTesseract, type RedactionBox, type ScanPreset, type TextReplacement,
  type WorkflowStep,
} from "./core.ts";
import type { OpParams } from "@/lib/ops";
import { NAMELESS } from "@/lib/marks";
import { DEFAULT_MAX_PARALLEL, mapPool, parseMaxParallel } from "./concurrency.ts";

const A = {
  b: (s: string) => `\x1b[1m${s}\x1b[0m`,
  d: (s: string) => `\x1b[90m${s}\x1b[0m`,
  g: (s: string) => `\x1b[32m${s}\x1b[0m`,
  r: (s: string) => `\x1b[31m${s}\x1b[0m`,
  y: (s: string) => `\x1b[33m${s}\x1b[0m`,
};

const HELP = `${A.b("pulp")} — local PDF toolkit. Nothing is uploaded.

${A.b("read")}   ${A.d("(add --json for machine-readable output)")}
  inspect <in.pdf>                    page count, sizes, metadata, encryption, form fields
  text <in.pdf> [--page N]            extract the text layer
  scan <in.pdf>                       privacy scan: PII, metadata leaks, text too small to see
  compare <a.pdf> <b.pdf>             sentence-level text diff
  fingerprint <file>                  SHA-256 and SHA-1
  ocr <in.pdf> [--lang eng]           OCR a scanned PDF ${A.d("(needs tesseract)")}

${A.b("write")}  ${A.d("(default output is <name>-<command>.pdf; override with -o)")}
  merge <a.pdf> <b.pdf> [...] -o out.pdf
  split <in.pdf> [--ranges "1-3,7"] [--out-dir DIR]   ${A.d("no --ranges = one file per page")}
  pages <in.pdf> --select "3,1,2" [--drop]            ${A.d("keep+reorder, or --drop to remove")}
  compress <in.pdf> [--level light|medium|heavy]      ${A.d("needs ghostscript")}
  compress <in.pdf> --target 5MB                      ${A.d("shrink until it fits — 800KB, 5MB, 2.5 (=MB)")}
  rotate <in.pdf> [--degrees 90]
  crop <in.pdf> [--top N] [--right N] [--bottom N] [--left N]
  watermark <in.pdf> [--text CONFIDENTIAL] [--opacity 0.15] [--size 60]
  page-numbers <in.pdf> [--format "n / total"] [--size 10]
  header-footer <in.pdf> [--header ""] [--footer "{page} / {total}"] [--size 10]
  flatten <in.pdf>                                    ${A.d("bake form fields")}
  strip-metadata <in.pdf>
  resize-a4 <in.pdf>
  repair <in.pdf>                                     ${A.d("tolerant parse + clean rewrite")}
  images-to-pdf <a.jpg> <b.png> [...]
  pdf-to-images <in.pdf> [--format png|jpeg] [--dpi 144] [--out-dir DIR]
  scan-images <a.jpg> [...] [--preset enhance|grayscale|bw|original]
  invert <in.pdf> [--grayscale]
  redact <in.pdf> --match TEXT [...]                  ${A.d(`every page becomes a picture; default: ${NAMELESS}`)}
  redact <in.pdf> --box "PAGE:X,Y,W,H" [...]          ${A.d("normalized 0..1 coordinates")}
  unlock <in.pdf> [--password PW]                     ${A.d("rebuilds pages as images")}
  encrypt <in.pdf> --password PW [--owner-password PW]
  encrypt | unlock <in.pdf> --password-stdin          ${A.d("not kept in the shell history; owner password on line 2")}
  create <in.md|in.txt|-> [--mode markdown|text] [--theme light|dark]
  csv <in.csv> [-o out.pdf]
  excel-to-pdf <in.xlsx> [--sheet NAME]
  pdf-to-excel <in.pdf>
  pdf-to-word <in.pdf>
  word-to-pdf <in.docx>                               ${A.d("needs local LibreOffice")}
  edit-text <in.pdf> --replace "old=new" [...]
  workflow <in.pdf> --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"

${A.b("flags")}
  -o, --out PATH    output file          --json    JSON to stdout (read commands)
  --out-dir DIR     output directory     --max-parallel N  bounded workers (default ${DEFAULT_MAX_PARALLEL})
  --force           replace files that are already there (-o PATH always does)
  -q, --quiet       suppress progress    -h, --help  this help
`;

// --- arg plumbing -----------------------------------------------------------

// `bun run src/cli.ts` / the linked shebang include the script at argv[1].
// A `bun build --compile` executable starts user arguments at argv[1].
// `--key=value` counts as `--key value`.
const argv = process.argv.slice(process.argv[1] === import.meta.path ? 2 : 1).flatMap((arg) => {
  const pair = /^(--[a-z-]+)=([^]*)$/.exec(arg);
  return pair ? [pair[1]!, pair[2]!] : [arg];
});

function pullFlag(args: string[], ...names: string[]): boolean {
  let found = false;
  for (const name of names) {
    const i = args.indexOf(name);
    if (i !== -1) {
      args.splice(i, 1);
      found = true;
    }
  }
  return found;
}

function pullVal(args: string[], ...names: string[]): string | undefined {
  for (const name of names) {
    const i = args.indexOf(name);
    if (i === -1) continue;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) fail(`${name} requires a value`);
    args.splice(i, 2);
    return value;
  }
  return undefined;
}

function pullVals(args: string[], ...names: string[]): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; ) {
    if (!names.includes(args[i]!)) {
      i++;
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      fail(`${args[i]} requires a value`);
    }
    values.push(value);
    args.splice(i, 2);
  }
  return values;
}

/** The lines after --password-stdin, or what --password says, which the shell history and `ps` show too. */
async function pullPassword(): Promise<string[] | undefined> {
  if (pullFlag(argv, "--password-stdin")) return (await Bun.stdin.text()).split(/\r?\n/);
  const given = pullVal(argv, "--password");
  return given === undefined ? undefined : [given];
}

/** Called with what is left once a command took all it knows. A typing mistake must not pass for done. */
function noExtra(left: string | undefined) {
  if (left !== undefined) fail(`can't use "${left}" here — run \`pulp --help\``);
}

function param(opId: string, key: string, raw: string): unknown {
  const standard = opInfo(opId)!.defaults[key];
  if (standard === undefined) fail(`there is no option "${key}" here — run \`pulp --help\``);
  if (typeof standard !== "number") return raw;
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n)) fail(`${key} needs a number, not "${raw}"`);
  return n;
}

/** Every remaining `--key value` pair becomes an op param. */
function pullParams(opId: string): OpParams {
  const params: OpParams = {};
  while (argv[0]?.startsWith("--")) {
    const key = argv[0].slice(2);
    params[key] = param(opId, key, pullVal(argv, argv[0])!);
  }
  noExtra(argv[0]);
  return params;
}

const json = pullFlag(argv, "--json");
const quiet = pullFlag(argv, "-q", "--quiet");
const outFlag = pullVal(argv, "-o", "--out");
const force = pullFlag(argv, "--force");
const maxParallelValue = pullVal(argv, "--max-parallel");
let maxParallel = DEFAULT_MAX_PARALLEL;

function note(msg: string) {
  // stderr, always — stdout stays clean so `pulp text x.pdf > out.txt` and
  // `pulp scan x.pdf --json | jq` both do the obvious thing.
  if (!quiet) console.error(A.d(msg));
}

function fail(msg: string): never {
  console.error(`${A.r("error")} ${msg}`);
  process.exit(1);
}

async function readIn(path: string): Promise<Uint8Array> {
  const file = Bun.file(path);
  if (!(await file.exists())) fail(`no such file: ${path}`);
  return new Uint8Array(await file.arrayBuffer());
}

/** For everything that changes the pages themselves: those of a locked PDF would come out blank. */
async function readUnlocked(path: string): Promise<Uint8Array> {
  const bytes = await readIn(path);
  if (await isLocked(bytes)) fail(`${path} is locked — run \`pulp unlock\` on it first`);
  return bytes;
}

function defaultOut(input: string, suffix: string, extension = "pdf"): string {
  const stem = basename(input, extname(input));
  return `${stem}-${suffix}.${extension}`;
}

function defaultDir(input: string, suffix: string): string {
  return `${basename(input, extname(input))}-${suffix}`;
}

/** Only a file the user named, or --force, is ever replaced. */
function keepExisting(paths: string[], elsewhere: string) {
  const there = force ? undefined : paths.find((path) => existsSync(path));
  if (there) fail(`${there} is already there — replace it with --force, or write elsewhere with ${elsewhere}`);
}

/** Asked before the work starts, which can take minutes. */
function outPath(fallback: string, advice = ""): string {
  if (outFlag !== undefined) return outFlag;
  keepExisting([fallback], `-o${advice}`);
  return fallback;
}

async function writeOut(bytes: Uint8Array, path: string, from?: number) {
  await Bun.write(path, bytes);
  announceWrite(bytes, path, from);
}

function announceWrite(bytes: Uint8Array, path: string, from?: number) {
  const size = fmt(bytes.byteLength);
  let delta = ` (${size})`;
  if (from && from !== bytes.byteLength) {
    const pct = Math.round(Math.abs(1 - bytes.byteLength / from) * 100);
    const direction = bytes.byteLength < from ? "smaller" : "larger";
    delta = ` (${fmt(from)} → ${size}, ${pct}% ${direction})`;
  }
  console.log(`${A.g("wrote")} ${resolve(path)}${A.d(delta)}`);
}

async function writeMany(outputs: Array<{ bytes: Uint8Array; path: string; from?: number }>) {
  keepExisting(outputs.map((output) => output.path), "--out-dir");
  await mapPool(outputs, maxParallel, async (output) => {
    await Bun.write(output.path, output.bytes);
  });
  for (const output of outputs) announceWrite(output.bytes, output.path, output.from);
}

function fmt(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function parseRedactionBox(value: string): RedactionBox {
  const [pageRaw, coordsRaw] = value.split(":", 2);
  const coords = coordsRaw?.split(",").map(Number);
  if (!pageRaw || !coords || coords.length !== 4 || coords.some((n) => !Number.isFinite(n))) {
    fail(`can't read redaction box "${value}" — use PAGE:X,Y,W,H, e.g. 1:0.1,0.2,0.3,0.05`);
  }
  return {
    page: Number(pageRaw),
    x: coords[0]!,
    y: coords[1]!,
    width: coords[2]!,
    height: coords[3]!,
  };
}

function parseReplacement(value: string, options: { regex: boolean; ignoreCase: boolean; page?: number }): TextReplacement {
  const separator = value.indexOf("=");
  if (separator <= 0) fail(`can't read replacement "${value}" — use old=new`);
  return {
    find: value.slice(0, separator),
    replace: value.slice(separator + 1),
    regex: options.regex,
    ignoreCase: options.ignoreCase,
    page: options.page,
  };
}

// --- commands ---------------------------------------------------------------

/** cli name → the op id in lib/ops.ts (the web app's registry). */
const OP_COMMANDS: Record<string, string> = {
  compress: "compress", // as a workflow step; the `compress` verb has its own case (--target)
  rotate: "rotate",
  crop: "crop",
  watermark: "watermark",
  "page-numbers": "pageNumbers",
  "header-footer": "headerFooter",
  flatten: "flatten",
  "strip-metadata": "stripMetadata",
  "resize-a4": "resizeA4",
};

async function main() {
  const cmd = argv.shift();
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(HELP);
    return;
  }
  maxParallel = parseMaxParallel(maxParallelValue);

  switch (cmd) {
    case "inspect": {
      const input = argv.shift() ?? fail("usage: pulp inspect <in.pdf>");
      noExtra(argv[0]);
      const info = await inspect(await readIn(input));
      if (json) return void console.log(JSON.stringify(info, null, 2));
      const sizes = new Set(info.pageSizes.map((p) => `${p.width}×${p.height}`));
      console.log(`${A.b(basename(input))}  ${info.pages} pages · ${fmt(info.bytes)}`);
      console.log(`  size      ${[...sizes].join(", ")} pt`);
      console.log(`  text      ${info.hasText ? "yes" : A.y("none on page 1 — if it is a scan, try `pulp ocr`")}`);
      console.log(`  encrypted ${info.encrypted ? A.y("yes") : "no"}`);
      console.log(`  form      ${info.hasForm ? "yes" : "no"}`);
      const meta = Object.entries(info.metadata);
      console.log(`  metadata  ${meta.length ? "" : A.d("(none)")}`);
      for (const [k, v] of meta) console.log(`    ${k.padEnd(14)} ${v}`);
      return;
    }

    case "text": {
      const input = argv.shift() ?? fail("usage: pulp text <in.pdf>");
      const only = pullVal(argv, "--page");
      noExtra(argv[0]);
      let pageTexts = await extractText(await readIn(input), maxParallel);
      if (only) pageTexts = pageTexts.filter((p) => p.page === Number(only));
      if (json) return void console.log(JSON.stringify(pageTexts, null, 2));
      for (const p of pageTexts) {
        if (!only) console.error(A.d(`--- page ${p.page} ---`));
        console.log(p.text.trim());
      }
      return;
    }

    case "scan": {
      const input = argv.shift() ?? fail("usage: pulp scan <in.pdf>");
      noExtra(argv[0]);
      const result = await scan(await readIn(input), maxParallel);
      if (json) return void console.log(JSON.stringify(result, null, 2));
      if (result.unread.length) console.log(`${A.y("not checked")} — next to no text on page ${result.unread.join(", ")}; look there yourself`);
      if (!result.findings.length) {
        console.log(`${result.unread.length ? "" : `${A.g("clean")} — `}no PII, metadata leaks, or tiny text found in the text of ${result.pageCount} pages`);
        return;
      }
      const tint = (s: string) => (s === "CRITICAL" ? A.r(s) : s === "HIGH" ? A.y(s) : A.d(s));
      console.log(`${A.b(basename(input))}  ${result.findings.length} findings · ${result.pageCount} pages\n`);
      for (const f of result.findings) {
        const where = f.page ? `p${f.pages.join(",")}` : "meta";
        console.log(`${tint(f.severity.padEnd(8))} ${A.b(f.label)} ${A.d(where)}`);
        console.log(`         ${f.value}`);
        console.log(`         ${A.d(f.context)}\n`);
      }
      return;
    }

    case "fingerprint": {
      const input = argv.shift() ?? fail("usage: pulp fingerprint <file>");
      noExtra(argv[0]);
      const result = await fingerprint(await readIn(input));
      const output = { file: basename(input), ...result };
      if (json) return void console.log(JSON.stringify(output, null, 2));
      console.log(`${A.b(output.file)}  ${fmt(result.bytes)} (${result.bytes} bytes)`);
      console.log(`  SHA-256  ${result.sha256}`);
      console.log(`  SHA-1    ${result.sha1}`);
      return;
    }

    case "compare": {
      const left = argv.shift() ?? fail("usage: pulp compare <a.pdf> <b.pdf>");
      const right = argv.shift() ?? fail("usage: pulp compare <a.pdf> <b.pdf>");
      const failOnDiff = pullFlag(argv, "--fail-on-diff");
      noExtra(argv[0]);
      const diffs = await comparePdfs(await readIn(left), await readIn(right), maxParallel);
      const changed = diffs.filter((diff) => !diff.same);
      if (json) {
        console.log(JSON.stringify({ pages: diffs.length, changed: changed.length, diffs }, null, 2));
      } else if (!changed.length) {
        console.log(`${A.g("identical")} text across ${diffs.length} pages`);
      } else {
        console.log(`${A.y(`${changed.length} of ${diffs.length} pages differ`)}`);
        for (const diff of changed) {
          console.log(`\n${A.b(`page ${diff.page}`)}`);
          for (const removed of diff.removed) console.log(`${A.r("−")} ${removed}`);
          for (const added of diff.added) console.log(`${A.g("+")} ${added}`);
        }
      }
      if (changed.length && failOnDiff) process.exitCode = 2;
      return;
    }

    case "ocr": {
      const input = argv.shift() ?? fail("usage: pulp ocr <in.pdf> [--lang eng]");
      const lang = pullVal(argv, "--lang") ?? "eng";
      noExtra(argv[0]);
      const pages = await ocrPdf(await readIn(input), lang, (page, total, status, progress) => {
        const pct = progress === undefined ? "" : ` ${Math.round(progress * 100)}%`;
        note(`page ${Math.max(1, page)} / ${total} · ${status}${pct}`);
      }, maxParallel);
      if (json) return void console.log(JSON.stringify(pages, null, 2));
      const text = pages.map((page) => `--- page ${page.page} ---\n${page.text}`).join("\n\n") + "\n";
      if (outFlag) {
        await Bun.write(outFlag, text);
        console.log(`${A.g("wrote")} ${resolve(outFlag)}${A.d(` (${fmt(Buffer.byteLength(text))})`)}`);
      } else {
        process.stdout.write(text);
      }
      return;
    }

    case "merge": {
      noExtra(argv.find((a) => a.startsWith("-")));
      const inputs = argv;
      if (inputs.length < 2) fail("usage: pulp merge <a.pdf> <b.pdf> [...] -o out.pdf");
      const to = outPath("merged.pdf");
      const files = await mapPool(inputs, maxParallel, readUnlocked);
      const out = await merge(files, maxParallel);
      await writeOut(out, to);
      return;
    }

    case "split": {
      const input = argv.shift() ?? fail("usage: pulp split <in.pdf> [--ranges \"1-3,7\"]");
      const ranges = pullVal(argv, "--ranges") ?? "";
      const outDir = pullVal(argv, "--out-dir");
      if (outFlag) fail("split writes several files — use --out-dir");
      noExtra(argv[0]);
      const parts = await split(await readUnlocked(input), ranges, maxParallel);
      const dir = outDir ?? ".";
      if (outDir) await mkdir(dir, { recursive: true });
      const stem = basename(input, extname(input));
      await writeMany(parts.map((part) => ({
        bytes: part.bytes,
        path: join(dir, `${stem}-${part.label}.pdf`),
      })));
      note(`${parts.length} files`);
      return;
    }

    case "pages": {
      const input = argv.shift() ?? fail("usage: pulp pages <in.pdf> --select \"1-3\" [--drop]");
      const drop = pullFlag(argv, "--drop");
      const select = pullVal(argv, "--select") ?? fail("--select is required, e.g. --select \"3,1,2\"");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "pages"));
      const out = await pages(await readUnlocked(input), select, drop);
      await writeOut(out, to);
      return;
    }

    case "repair": {
      const input = argv.shift() ?? fail("usage: pulp repair <in.pdf>");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "repaired"));
      const bytes = await readUnlocked(input);
      const output = await repairPdf(bytes);
      await writeOut(output, to, bytes.byteLength);
      return;
    }

    case "images-to-pdf": {
      noExtra(argv.find((arg) => arg.startsWith("-")));
      const inputs = argv;
      if (!inputs.length) fail("usage: pulp images-to-pdf <a.jpg> <b.png> [...]");
      const to = outPath("images.pdf");
      const images = await mapPool(
        inputs,
        maxParallel,
        async (input) => ({ name: basename(input), bytes: await readIn(input) })
      );
      const output = await imagesToPdf(images, maxParallel);
      await writeOut(output, to);
      return;
    }

    case "pdf-to-images": {
      const input = argv.shift() ?? fail("usage: pulp pdf-to-images <in.pdf> [--format png|jpeg] [--dpi 144]");
      const format = (pullVal(argv, "--format") ?? "png").toLowerCase();
      if (format !== "png" && format !== "jpeg" && format !== "jpg") {
        fail("--format must be png or jpeg");
      }
      const dpi = Number(pullVal(argv, "--dpi") ?? "144");
      const outDir = pullVal(argv, "--out-dir");
      noExtra(argv[0]);
      const images = await pdfToImages(
        await readIn(input),
        { format: format === "png" ? "png" : "jpeg", dpi },
        (page, total) => note(`rendering page ${page} / ${total}`),
        maxParallel
      );
      if (outFlag && images.length === 1) {
        await writeOut(images[0]!.bytes, outFlag);
        return;
      }
      if (outFlag && images.length > 1) fail("-o only applies to a one-page PDF; use --out-dir for multiple pages");
      const dir = outDir ?? defaultDir(input, "images");
      await mkdir(dir, { recursive: true });
      const width = String(images.length).length;
      await writeMany(images.map((image) => ({
        bytes: image.bytes,
        path: join(dir, `page_${String(image.page).padStart(width, "0")}.${image.extension}`),
      })));
      note(`${images.length} images`);
      return;
    }

    case "scan-images": {
      const preset = (pullVal(argv, "--preset") ?? "enhance") as ScanPreset;
      if (!["original", "enhance", "grayscale", "bw"].includes(preset)) {
        fail("--preset must be original, enhance, grayscale, or bw");
      }
      noExtra(argv.find((arg) => arg.startsWith("-")));
      const inputs = argv;
      if (!inputs.length) fail("usage: pulp scan-images <a.jpg> [...] [--preset enhance]");
      const to = outPath("scan.pdf");
      const images = await mapPool(
        inputs,
        maxParallel,
        async (input) => ({ name: basename(input), bytes: await readIn(input) })
      );
      const output = await scanImagesToPdf(images, preset, (page, total) =>
        note(`processing page ${page} / ${total}`)
      , maxParallel);
      await writeOut(output, to);
      return;
    }

    case "invert": {
      const input = argv.shift() ?? fail("usage: pulp invert <in.pdf> [--grayscale]");
      const grayscale = pullFlag(argv, "--grayscale");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "inverted"));
      const bytes = await readIn(input);
      const output = await invertPdf(bytes, grayscale, (page, total) =>
        note(`inverting page ${page} / ${total}`)
      , maxParallel);
      await writeOut(output, to, bytes.byteLength);
      return;
    }

    case "redact": {
      const input = argv.shift() ?? fail("usage: pulp redact <in.pdf> --match TEXT | --box PAGE:X,Y,W,H");
      const regex = pullFlag(argv, "--regex");
      const ignoreCase = pullFlag(argv, "--ignore-case", "-i");
      const matches = pullVals(argv, "--match");
      const boxes = pullVals(argv, "--box").map(parseRedactionBox);
      if (!matches.length && !boxes.length) fail("at least one --match or --box is required");
      noExtra(argv[0]);
      const to = outPath(NAMELESS, "; to keep what is blacked out there, redact that file");
      const bytes = await readUnlocked(input);
      const result = await redactPdf(
        bytes,
        { matches, boxes, regex, ignoreCase },
        (page, total) => note(`burning in page ${page} / ${total}`),
        maxParallel
      );
      await writeOut(result.bytes, to, bytes.byteLength);
      note(`${result.redactions} redactions · all ${result.pages} pages are pictures now, and the file holds nothing else`);
      return;
    }

    case "unlock": {
      const input = argv.shift() ?? fail("usage: pulp unlock <in.pdf> --password PW");
      const [password] = (await pullPassword()) ?? [""]; // one that is only protected against changes needs none
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "unlocked"));
      const bytes = await readIn(input);
      const output = await unlockPdf(bytes, password, (page, total) =>
        note(`rebuilding page ${page} / ${total}`)
      , maxParallel);
      await writeOut(output, to, bytes.byteLength);
      note("output pages are flat images; the original text layer is intentionally removed");
      return;
    }

    case "encrypt": {
      const input = argv.shift() ?? fail("usage: pulp encrypt <in.pdf> --password PW");
      const [password, second] = (await pullPassword()) ?? fail("--password or --password-stdin is required");
      const owner = pullVal(argv, "--owner-password") ?? (second || undefined);
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "encrypted"));
      const out = await encrypt(await readIn(input), password, owner);
      await writeOut(out, to);
      note("RC4-128 (PDF standard handler r3) — deters casual opening, not a determined attacker");
      return;
    }

    case "create": {
      const input = argv.shift() ?? fail("usage: pulp create <in.md|in.txt|-> [--mode markdown|text]");
      const inferredMode = /\.txt$/i.test(input) ? "text" : "markdown";
      const mode = pullVal(argv, "--mode") ?? inferredMode;
      const theme = pullVal(argv, "--theme") ?? "light";
      noExtra(argv[0]);
      if (mode !== "markdown" && mode !== "text") fail("--mode must be markdown or text");
      if (theme !== "light" && theme !== "dark") fail("--theme must be light or dark");
      const source = input === "-" ? await Bun.stdin.text() : await Bun.file(input).text();
      if (!source.trim()) fail("input text is empty");
      const output = await createPdf(source, { mode, theme });
      const target = outPath(input === "-" ? "document.pdf" : defaultOut(input, "document"));
      await writeOut(output, target);
      return;
    }

    case "compress": {
      const input = argv.shift() ?? fail("usage: pulp compress <in.pdf> [--level heavy | --target 5MB]");
      const target = pullVal(argv, "--target");
      const level = pullVal(argv, "--level");
      if (target !== undefined && level !== undefined) fail("give --level or --target, not both");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "compressed"));
      const bytes = await readIn(input);

      if (target === undefined) {
        const out = await compress(bytes, level);
        if (out.byteLength === bytes.byteLength) {
          note("already well-compressed — kept the original (never returns a bigger file)");
        }
        await writeOut(out, to, bytes.byteLength);
        return;
      }

      const ceiling = parseSize(target);
      if (bytes.byteLength <= ceiling) {
        note(`already under ${fmt(ceiling)} — nothing to do`);
        await writeOut(bytes, to);
        return;
      }
      const result = await compressToTarget(bytes, ceiling, (i, total, size) => {
        if (size !== null) note(`  attempt ${i}/${total} → ${fmt(size)}`);
      });
      await writeOut(result.bytes, to, bytes.byteLength);
      if (!result.reached) {
        // best-effort, not a failure — but say so plainly rather than implying success
        console.error(
          `${A.y("target not reached")} — ${fmt(ceiling)} asked, ${fmt(result.bytes.byteLength)} is the smallest ` +
            `the ladder could produce without destroying the pages`
        );
      }
      return;
    }

    case "excel-to-pdf": {
      const input = argv.shift() ?? fail("usage: pulp excel-to-pdf <in.xlsx> [--sheet NAME]");
      const sheet = pullVal(argv, "--sheet");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "table"));
      const output = await excelToPdf(await readIn(input), sheet);
      await writeOut(output, to);
      return;
    }

    case "pdf-to-excel": {
      const input = argv.shift() ?? fail("usage: pulp pdf-to-excel <in.pdf>");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "table", "xlsx"));
      const output = await pdfToExcel(await readIn(input), maxParallel);
      await writeOut(output, to);
      return;
    }

    case "pdf-to-word": {
      const input = argv.shift() ?? fail("usage: pulp pdf-to-word <in.pdf>");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "document", "docx"));
      const output = await pdfToWord(await readIn(input), maxParallel);
      await writeOut(output, to);
      return;
    }

    case "word-to-pdf": {
      const input = argv.shift() ?? fail("usage: pulp word-to-pdf <in.docx>");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "document"));
      const output = await wordToPdf(await readIn(input), basename(input));
      await writeOut(output, to);
      return;
    }

    case "edit-text": {
      const input = argv.shift() ?? fail("usage: pulp edit-text <in.pdf> --replace \"old=new\"");
      const regex = pullFlag(argv, "--regex");
      const ignoreCase = pullFlag(argv, "--ignore-case", "-i");
      const pageRaw = pullVal(argv, "--page");
      const page = pageRaw ? Number(pageRaw) : undefined;
      if (page !== undefined && (!Number.isInteger(page) || page < 1)) fail("--page must be a positive integer");
      const replacements = pullVals(argv, "--replace").map((value) =>
        parseReplacement(value, { regex, ignoreCase, page })
      );
      if (!replacements.length) fail("at least one --replace old=new is required");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "edited"));
      const bytes = await readUnlocked(input);
      const result = await editPdfText(bytes, replacements, maxParallel);
      const left = `page${result.left.length > 1 ? "s" : ""} ${result.left.join(", ")}`;
      if (!result.edits) fail(result.left.length ? `can't change the matching words on ${left}` : "no matching text runs found");
      await writeOut(result.bytes, to, bytes.byteLength);
      note(`${result.edits} text runs edited`);
      if (result.left.length) console.error(`matching words that pulp can't change are still on ${left}`);
      return;
    }

    case "csv": {
      const input = argv.shift() ?? fail("usage: pulp csv <in.csv> [-o out.pdf]");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "table"));
      const out = await csvToPdf(await Bun.file(input).text());
      await writeOut(out, to);
      return;
    }

    case "workflow": {
      const input = argv.shift() ?? fail("usage: pulp workflow <in.pdf> --steps \"compress:level=heavy,watermark\"");
      const spec = pullVal(argv, "--steps") ?? fail("--steps is required");
      noExtra(argv[0]);
      const to = outPath(defaultOut(input, "workflow"));
      const steps = parseSteps(spec);
      const bytes = await readUnlocked(input);
      const out = await runWorkflow(bytes, steps, (i, op) => note(`[${i + 1}/${steps.length}] ${op}`));
      await writeOut(out, to, bytes.byteLength);
      return;
    }

    default: {
      const opId = OP_COMMANDS[cmd];
      if (!opId) fail(`unknown command "${cmd}" — run \`pulp --help\``);
      const input = argv.shift() ?? fail(`usage: pulp ${cmd} <in.pdf>`);
      const params = pullParams(opId);
      const to = outPath(defaultOut(input, cmd));
      const bytes = await readUnlocked(input);
      const out = await runOp(opId, bytes, params);
      await writeOut(out, to, bytes.byteLength);
      return;
    }
  }
}

/** "compress:level=heavy,watermark:text=DRAFT,strip-metadata" → steps */
function parseSteps(spec: string): WorkflowStep[] {
  // a comma or semicolon that belongs to a text is written \, or \;
  return spec.split(/(?<!\\),/).map((chunk) => {
    const [name, ...rest] = chunk.trim().split(":");
    const opId = OP_COMMANDS[name!.trim()];
    if (!opId) fail(`unknown step "${name}" — run \`pulp --help\` for the op list`);
    const params: OpParams = {};
    for (const pair of rest.join(":").split(/(?<!\\);/)) {
      if (!pair.trim()) continue;
      const [key, ...value] = pair.split("=");
      const option = key!.trim();
      params[option] = param(opId, option, value.join("=").replace(/\\([,;])/g, "$1"));
    }
    return { op: opId, params };
  });
}

// an ordinary end, so that the private folder of a running program is cleared first
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => process.exit(128 + constants.signals[signal]));
}

main().catch((e) => {
  if (e instanceof MissingGhostscript) fail(e.message);
  if (e instanceof MissingLibreOffice) fail(e.message);
  if (e instanceof MissingTesseract) fail(e.message);
  fail(e instanceof Error ? e.message : String(e));
});
