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
import { mkdir } from "node:fs/promises";
import {
  compress, compressToTarget, csvToPdf, encrypt, extractText, inspect, merge, pages,
  parseSize, runOp, runWorkflow, scan, split, MissingGhostscript, type WorkflowStep,
} from "./core.ts";
import type { OpParams } from "@/lib/ops";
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
  scan <in.pdf>                       privacy scan: PII, metadata leaks, hidden text layers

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
  encrypt <in.pdf> --password PW [--owner-password PW]
  csv <in.csv> [-o out.pdf]
  workflow <in.pdf> --steps "compress:level=heavy,watermark:text=DRAFT,strip-metadata"

${A.b("flags")}
  -o, --out PATH    output file          --json    JSON to stdout (read commands)
  --out-dir DIR     output directory     --max-parallel N  bounded workers (default ${DEFAULT_MAX_PARALLEL})
  -q, --quiet       suppress progress    -h        this help
`;

// --- arg plumbing -----------------------------------------------------------

const argv = process.argv.slice(2);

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
    if (i !== -1 && i + 1 < args.length) {
      const [, value] = args.splice(i, 2);
      return value;
    }
  }
  return undefined;
}

/** Every remaining `--key value` pair becomes an op param, numbers coerced. */
function pullParams(args: string[]): OpParams {
  const params: OpParams = {};
  for (let i = 0; i < args.length; ) {
    const token = args[i]!;
    if (!token.startsWith("--")) {
      i++;
      continue;
    }
    const key = token.slice(2);
    const raw = args[i + 1];
    if (raw === undefined || raw.startsWith("--")) {
      params[key] = true;
      args.splice(i, 1);
    } else {
      params[key] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
      args.splice(i, 2);
    }
  }
  return params;
}

const json = pullFlag(argv, "--json");
const quiet = pullFlag(argv, "-q", "--quiet");
const outFlag = pullVal(argv, "-o", "--out");
const outDir = pullVal(argv, "--out-dir");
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

function defaultOut(input: string, suffix: string): string {
  const stem = basename(input, extname(input));
  return `${stem}-${suffix}.pdf`;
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
      const info = await inspect(await readIn(input));
      if (json) return void console.log(JSON.stringify(info, null, 2));
      const sizes = new Set(info.pageSizes.map((p) => `${p.width}×${p.height}`));
      console.log(`${A.b(basename(input))}  ${info.pages} pages · ${fmt(info.bytes)}`);
      console.log(`  size      ${[...sizes].join(", ")} pt`);
      console.log(`  text      ${info.hasText ? "yes" : A.y("none — likely a scan (try `pulp scan`)")}`);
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
      const result = await scan(await readIn(input), maxParallel);
      if (json) return void console.log(JSON.stringify(result, null, 2));
      if (!result.findings.length) {
        console.log(`${A.g("clean")} — no PII, metadata leaks, or hidden text found in ${result.pageCount} pages`);
        return;
      }
      const tint = (s: string) => (s === "CRITICAL" ? A.r(s) : s === "HIGH" ? A.y(s) : A.d(s));
      console.log(`${A.b(basename(input))}  ${result.findings.length} findings · ${result.pageCount} pages\n`);
      for (const f of result.findings) {
        const where = f.page ? `p${f.page}` : "meta";
        console.log(`${tint(f.severity.padEnd(8))} ${A.b(f.label)} ${A.d(where)}`);
        console.log(`         ${f.value}`);
        console.log(`         ${A.d(f.context)}\n`);
      }
      return;
    }

    case "merge": {
      const inputs = argv.filter((a) => !a.startsWith("-"));
      if (inputs.length < 2) fail("usage: pulp merge <a.pdf> <b.pdf> [...] -o out.pdf");
      const files = await mapPool(inputs, maxParallel, readIn);
      const out = await merge(files, maxParallel);
      await writeOut(out, outFlag ?? "merged.pdf");
      return;
    }

    case "split": {
      const input = argv.shift() ?? fail("usage: pulp split <in.pdf> [--ranges \"1-3,7\"]");
      const ranges = pullVal(argv, "--ranges") ?? "";
      const parts = await split(await readIn(input), ranges, maxParallel);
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
      const out = await pages(await readIn(input), select, drop);
      await writeOut(out, outFlag ?? defaultOut(input, "pages"));
      return;
    }

    case "encrypt": {
      const input = argv.shift() ?? fail("usage: pulp encrypt <in.pdf> --password PW");
      const password = pullVal(argv, "--password") ?? fail("--password is required");
      const owner = pullVal(argv, "--owner-password");
      const out = await encrypt(await readIn(input), password, owner);
      await writeOut(out, outFlag ?? defaultOut(input, "encrypted"));
      note("RC4-128 (PDF standard handler r3) — deters casual opening, not a determined attacker");
      return;
    }

    case "compress": {
      const input = argv.shift() ?? fail("usage: pulp compress <in.pdf> [--level heavy | --target 5MB]");
      const target = pullVal(argv, "--target");
      const bytes = await readIn(input);

      if (!target) {
        const level = pullVal(argv, "--level") ?? "medium";
        const out = await compress(bytes, level);
        if (out.byteLength === bytes.byteLength) {
          note("already well-compressed — kept the original (never returns a bigger file)");
        }
        await writeOut(out, outFlag ?? defaultOut(input, "compressed"), bytes.byteLength);
        return;
      }

      const ceiling = parseSize(target);
      if (bytes.byteLength <= ceiling) {
        note(`already under ${fmt(ceiling)} — nothing to do`);
        await writeOut(bytes, outFlag ?? defaultOut(input, "compressed"));
        return;
      }
      const result = await compressToTarget(bytes, ceiling, (i, total, size) => {
        if (size !== null) note(`  attempt ${i}/${total} → ${fmt(size)}`);
      });
      await writeOut(result.bytes, outFlag ?? defaultOut(input, "compressed"), bytes.byteLength);
      if (!result.reached) {
        // best-effort, not a failure — but say so plainly rather than implying success
        console.error(
          `${A.y("target not reached")} — ${fmt(ceiling)} asked, ${fmt(result.bytes.byteLength)} is the smallest ` +
            `the ladder could produce without destroying the pages`
        );
      }
      return;
    }

    case "csv": {
      const input = argv.shift() ?? fail("usage: pulp csv <in.csv> [-o out.pdf]");
      const out = await csvToPdf(await Bun.file(input).text());
      await writeOut(out, outFlag ?? defaultOut(input, "table"));
      return;
    }

    case "workflow": {
      const input = argv.shift() ?? fail("usage: pulp workflow <in.pdf> --steps \"compress:level=heavy,watermark\"");
      const spec = pullVal(argv, "--steps") ?? fail("--steps is required");
      const steps = parseSteps(spec);
      const bytes = await readIn(input);
      const out = await runWorkflow(bytes, steps, (i, op) => note(`[${i + 1}/${steps.length}] ${op}`));
      await writeOut(out, outFlag ?? defaultOut(input, "workflow"), bytes.byteLength);
      return;
    }

    default: {
      const opId = OP_COMMANDS[cmd];
      if (!opId) fail(`unknown command "${cmd}" — run \`pulp --help\``);
      const input = argv.shift() ?? fail(`usage: pulp ${cmd} <in.pdf>`);
      const params = pullParams(argv);
      const bytes = await readIn(input);
      const out = await runOp(opId, bytes, params);
      await writeOut(out, outFlag ?? defaultOut(input, cmd), bytes.byteLength);
      return;
    }
  }
}

/** "compress:level=heavy,watermark:text=DRAFT,strip-metadata" → steps */
function parseSteps(spec: string): WorkflowStep[] {
  return spec.split(",").map((chunk) => {
    const [name, ...rest] = chunk.trim().split(":");
    const opId = OP_COMMANDS[name!.trim()];
    if (!opId) fail(`unknown step "${name}" — run \`pulp --help\` for the op list`);
    const params: OpParams = {};
    for (const pair of rest.join(":").split(";")) {
      if (!pair.trim()) continue;
      const [key, ...value] = pair.split("=");
      const raw = value.join("=");
      params[key!.trim()] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    }
    return { op: opId, params };
  });
}

main().catch((e) => {
  if (e instanceof MissingGhostscript) fail(e.message);
  fail(e instanceof Error ? e.message : String(e));
});
