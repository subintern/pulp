// Node-side smoke test of the core PDF logic (merge/split/encrypt/scanner
// patterns). UI + Ghostscript WASM are exercised separately in a browser.
import { PDFDocument, StandardFonts } from "pdf-lib";
import assert from "node:assert";

// --- build a fixture PDF with metadata + PII text ---------------------------
const doc = await PDFDocument.create();
doc.setAuthor("Test Author");
doc.setProducer("pulp-smoke");
const font = await doc.embedFont(StandardFonts.Helvetica);
for (let i = 0; i < 3; i++) {
  const page = doc.addPage([400, 300]);
  page.drawText(`Page ${i + 1} — contact test@example.com card 4111 1111 1111 1111`, {
    x: 20,
    y: 150,
    size: 10,
    font,
  });
}
const fixture = await doc.save();
console.log("fixture:", fixture.length, "bytes, 3 pages");

// --- merge ------------------------------------------------------------------
{
  const out = await PDFDocument.create();
  for (const src of [fixture, fixture]) {
    const d = await PDFDocument.load(src);
    (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p));
  }
  const bytes = await out.save();
  const check = await PDFDocument.load(bytes);
  assert.equal(check.getPageCount(), 6);
  console.log("merge: 3+3 → 6 pages OK");
}

// --- split (range 2-3) --------------------------------------------------------
{
  const src = await PDFDocument.load(fixture);
  const out = await PDFDocument.create();
  (await out.copyPages(src, [1, 2])).forEach((p) => out.addPage(p));
  const check = await PDFDocument.load(await out.save());
  assert.equal(check.getPageCount(), 2);
  console.log("split: range 2-3 → 2 pages OK");
}

// --- parseRanges --------------------------------------------------------------
{
  const { parseRanges } = await import("../lib/pdf.ts");
  const r = parseRanges("1-2, 3, 9", 3);
  assert.deepEqual(r.valid, [
    [1, 2],
    [3, 3],
  ]);
  assert.equal(r.errors.length, 1);
  console.log("parseRanges: valid + out-of-range error OK");
}

// --- encrypt ------------------------------------------------------------------
{
  const { encryptPdf } = await import("../lib/encrypt.ts");
  const enc = await encryptPdf(fixture, "hunter2", null);
  const text = Buffer.from(enc).toString("latin1");
  assert(text.includes("/Encrypt"), "trailer must reference /Encrypt");
  assert(text.includes("/Standard"), "handler must be /Standard");
  // pdf-lib should now refuse to load it without ignoreEncryption
  let threw = false;
  try {
    await PDFDocument.load(enc);
  } catch (e) {
    threw = /encrypted/i.test(e.message);
  }
  assert(threw, "encrypted output should be detected as encrypted");
  console.log("encrypt:", enc.length, "bytes, /Encrypt dict present, detected as encrypted OK");
}

// --- scanner patterns (browser covers the full pipeline; Node can't resolve
// the extensionless ./pdf import inside scanner.ts under --experimental-strip-types,
// so pattern behavior is asserted in the playwright pass instead) --------------
if (process.env.SMOKE_SCANNER) {
  const { PATTERNS } = await import("../lib/scanner.ts");
  const sample =
    "email test@example.com card 4111111111111111 pan ABCDE1234F aadhaar 2345 6789 0123 ifsc HDFC0001234 acct: my bank account 123456789012";
  const hits = [];
  for (const [type, p] of Object.entries(PATTERNS)) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    let m;
    while ((m = re.exec(sample)) !== null) {
      if (p.validate(m[0].trim(), sample)) hits.push(type);
    }
  }
  for (const expect of ["EMAIL", "CREDIT_CARD", "PAN", "AADHAAR", "IFSC", "BANK_ACCOUNT"]) {
    assert(hits.includes(expect), `expected ${expect} in ${hits}`);
  }
  console.log("scanner:", [...new Set(hits)].join(", "), "OK");
}

console.log("\nall smoke checks passed ✓");
