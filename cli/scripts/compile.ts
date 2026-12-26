#!/usr/bin/env bun

// Build a genuinely standalone Pulp executable.
//
// @napi-rs/canvas selects its platform .node file indirectly. Bun only embeds
// native addons that are directly referenced, so this script creates a tiny
// temporary entrypoint importing the current platform binding before cli.ts.
// The files of the text engine are only read by name, so it packs them in too.

import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const platformPackage: Record<string, string> = {
  "darwin-arm64": "@napi-rs/canvas-darwin-arm64",
  "darwin-x64": "@napi-rs/canvas-darwin-x64",
  "linux-arm64": "@napi-rs/canvas-linux-arm64-gnu",
  "linux-x64": "@napi-rs/canvas-linux-x64-gnu",
  "win32-arm64": "@napi-rs/canvas-win32-arm64-msvc",
  "win32-x64": "@napi-rs/canvas-win32-x64-msvc",
};

const key = `${process.platform}-${process.arch}`;
const packageName = platformPackage[key];
if (!packageName) throw new Error(`standalone builds are not configured for ${key}`);

let bindingPath: string;
try {
  bindingPath = require.resolve(packageName);
} catch {
  throw new Error(
    `${packageName} is not installed — run \`bun install\` on the target platform before compiling`
  );
}

const cliRoot = resolve(import.meta.dir, "..");
const outfile = resolve(cliRoot, process.argv[2] ?? "dist/pulp");
await mkdir(resolve(outfile, ".."), { recursive: true });
const temporaryDirectory = await mkdtemp(join(tmpdir(), "pulp-compile-"));
const entrypoint = join(temporaryDirectory, "entry.ts");
const engineRoot = resolve(cliRoot, "../public/pdf-text");
const engineParts = ["pulp_pdf_bg.wasm", ...(await readdir(join(engineRoot, "faces"))).map((name) => `faces/${name}`)];

try {
  await writeFile(
    entrypoint,
    `import nativeCanvasBinding from ${JSON.stringify(bindingPath)};\n` +
      `globalThis.__PULP_CANVAS_NATIVE_BINDING__ = nativeCanvasBinding;\n` +
      engineParts.map((name, i) => `import part${i} from ${JSON.stringify(join(engineRoot, name))} with { type: "file" };\n`).join("") +
      `globalThis.__PULP_TEXT_ENGINE__ = { ${engineParts.map((name, i) => `${JSON.stringify(name)}: part${i}`).join(", ")} };\n` +
      `await import(${JSON.stringify(join(cliRoot, "src/cli.ts"))});\n`
  );
  const result = await Bun.build({
    entrypoints: [entrypoint],
    compile: { outfile },
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }

  if (process.platform === "darwin") {
    const signed = Bun.spawnSync(["codesign", "--force", "--sign", "-", outfile], {
      stdout: "inherit",
      stderr: "inherit",
    });
    if (!signed.success) throw new Error("codesign failed");
  }
  console.log(outfile);
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
