#!/usr/bin/env bun

// @napi-rs/canvas resolves platform bindings indirectly. Pulp's compile
// wrapper embeds the binding and exposes it on globalThis; teach the generated
// loader to consume that binding before its normal package-resolution fallback.

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const loader = resolve(import.meta.dir, "../node_modules/@napi-rs/canvas/js-binding.js");
const marker = "globalThis.__PULP_CANVAS_NATIVE_BINDING__";
const needle = "function requireNative() {\n";
const injection =
  `${needle}` +
  `  if (${marker}) {\n` +
  `    return ${marker}\n` +
  `  }\n`;

const source = await readFile(loader, "utf8");
if (!source.includes(marker)) {
  if (!source.includes(needle)) {
    throw new Error("@napi-rs/canvas loader shape changed; update patch-canvas-loader.ts");
  }
  await writeFile(loader, source.replace(needle, injection));
}
