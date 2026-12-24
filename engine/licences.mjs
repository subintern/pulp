// Collects the licence texts of every crate in the wasm build into one file.
// Usage: node licences.mjs <cargo metadata json> <crates.txt> <out>
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [, , metadata, crates, out] = process.argv;
const inBuild = new Set(readFileSync(crates, "utf8").trim().split("\n").map((l) => l.split("|")[0].replace(/ v/, " ")));
const texts = new Map(); // same text once, with everyone it belongs to
const { packages } = JSON.parse(readFileSync(metadata, "utf8"));
for (const p of packages) {
  if (!inBuild.has(`${p.name} ${p.version}`)) continue;
  // alloc-stdlib inherits the Dropbox licence bundled by its sibling crate.
  const source = p.name === "alloc-stdlib" ? packages.find((q) => q.name === "alloc-no-stdlib") : p;
  const dir = dirname(source.manifest_path);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && !/\.(rs|html)$/.test(f)) : [];
  const who = `${p.name} ${p.version} (${p.license ?? "see text"})${p.authors?.length ? `, ${p.authors.join(", ")}` : ""}`;
  if (!files.length && p.name.startsWith("reader-")) {
    const shared = "See reader-ops-MIT.txt and reader-ops-APACHE.txt (Darkline workspace).";
    texts.set(shared, [...(texts.get(shared) ?? []), who]);
    continue;
  }
  if (!files.length) texts.set(`(No licence file in the package. Declared: ${p.license}. ${p.repository ?? ""})\n#${p.name}`, [who]);
  for (const f of files) {
    let text;
    try {
      text = readFileSync(join(dir, f), "utf8").trim();
    } catch {
      continue; // a folder called LICENSES
    }
    texts.set(text, [...(texts.get(text) ?? []), who]);
  }
}
writeFileSync(out, [...texts].map(([text, who]) => `${who.join("\n")}\n\n${text.replace(/\n#[^\n]*$/, "")}`).join(`\n\n${"=".repeat(78)}\n\n`) + "\n");
