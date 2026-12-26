#!/usr/bin/env bash
# Builds public/pdf-text/ (the wasm engine behind "Change the text" and "Black out parts").
# Needs git, Rust with rustup, node and curl. Takes about two minutes the first time.
# The engine is pinned: raise COMMIT on purpose, then run the comparison in engine/README.md again.
set -euo pipefail
COMMIT=0f479720ffbe32039a055c2c94c9f0a32ace676d
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${ENGINE_SRC:-$HOME/.cache/pulp-engine/src}
OUT=$HERE/../public/pdf-text

if [ ! -d "$SRC" ]; then
  git clone --filter=blob:none https://github.com/anomalyco/darkline "$SRC"
  git -C "$SRC" checkout --detach "$COMMIT"
fi
if [ "$(git -C "$SRC" rev-parse HEAD)" != "$COMMIT" ]; then
  echo "The cached text engine is not at $COMMIT. Point ENGINE_SRC at the pinned checkout." >&2
  exit 1
fi
rm -rf "$SRC/crates/pulp-pdf"
mkdir -p "$SRC/crates/pulp-pdf"
cp -R "$HERE/Cargo.toml" "$HERE/src" "$HERE/tests" "$SRC/crates/pulp-pdf/"
cd "$SRC"
grep -q '"crates/pulp-pdf"' Cargo.toml || sed -i 's|^members = \[|&"crates/pulp-pdf", |' Cargo.toml

export CARGO_PROFILE_RELEASE_OPT_LEVEL=z CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 CARGO_PROFILE_RELEASE_PANIC=abort
rustup target add wasm32-unknown-unknown >/dev/null
cargo test -p pulp-pdf
cargo build -p pulp-pdf --release --target wasm32-unknown-unknown

VERSION=$(cargo tree -p pulp-pdf --target wasm32-unknown-unknown --depth 1 --prefix none | sed -n 's/^wasm-bindgen v//p')
BINDGEN=$HOME/.cache/pulp-engine/wasm-bindgen-$VERSION
if [ ! -x "$BINDGEN" ]; then
  mkdir -p "$(dirname "$BINDGEN")"
  curl -fsSL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$VERSION/wasm-bindgen-$VERSION-x86_64-unknown-linux-musl.tar.gz" | tar xz -O "wasm-bindgen-$VERSION-x86_64-unknown-linux-musl/wasm-bindgen" >"$BINDGEN"
  chmod +x "$BINDGEN"
fi
rm -rf target/pulp-web "$OUT"
"$BINDGEN" --target web --no-typescript --out-dir target/pulp-web target/wasm32-unknown-unknown/release/pulp_pdf.wasm
mkdir -p "$OUT/faces"
"$(bash scripts/install-binaryen.sh)/wasm-opt" -Oz --all-features --strip-debug --strip-producers target/pulp-web/pulp_pdf_bg.wasm -o "$OUT/pulp_pdf_bg.wasm"
cp target/pulp-web/pulp_pdf.js "$HERE/worker.js" "$OUT/"
cp crates/ops/fonts/*.ttf.z "$OUT/faces/"

# what is in the build, for the licences page
cargo tree -p pulp-pdf --target wasm32-unknown-unknown -e normal --prefix none --format '{p}|{l}' | sed -E 's/ \([^|]*\)//g; s/ \(\*\)$//' | grep -v '^pulp-pdf ' | LC_ALL=C sort -u >"$HERE/crates.txt"
cp LICENSE-MIT LICENSE-APACHE "$HERE/"
LIC=$HERE/../public/licences
mkdir -p "$LIC"
cp LICENSE-MIT "$LIC/reader-ops-MIT.txt"
cp LICENSE-APACHE "$LIC/reader-ops-APACHE.txt"
for f in Caladea Carlito Liberation; do cp "crates/ops/fonts/LICENSE-$f.txt" "$LIC/font-$f.txt"; done
cargo metadata --format-version 1 --filter-platform wasm32-unknown-unknown >target/pulp-metadata.json
node "$HERE/licences.mjs" target/pulp-metadata.json "$HERE/crates.txt" "$LIC/text-engine-crates.txt"
ls -l "$OUT"
