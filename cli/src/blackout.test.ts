// "Black out parts" from the search to the check, without a browser: Find (lib/text.ts), the text
// engine (public/pdf-text) and the second reading of the saved file (lib/leaks.ts).
// The people, addresses and numbers in the files are invented.

import { beforeAll, expect, mock, test } from "bun:test";
// @ts-expect-error built by engine/build.sh, without types
import init, { remove_areas } from "../../public/pdf-text/pulp_pdf.js";
import { leaks } from "@/lib/leaks";
import * as pdf from "@/lib/pdf";
import { loadHeadlessPdfjs } from "./pdf-runtime.ts";

mock.module("@/lib/pdf", () => ({ ...pdf, loadPdfjs: loadHeadlessPdfjs }));
// only now, so they get the pdf.js above
const { findAll, pageWords, wordRule } = await import("@/lib/text");
const { openDoc } = await import("@/lib/doc");

const NAME = "Kranzelmann";
const WORDS = [NAME, "zoe.kranzelmann@example.org", "4821 7730 1195"];

beforeAll(async () => {
  await init({ module_or_path: await Bun.file(new URL("../../public/pdf-text/pulp_pdf_bg.wasm", import.meta.url)).arrayBuffer() });
});

const fixture = async (name: string) => new Uint8Array(await Bun.file(new URL(`../../engine/tests/data/${name}.pdf`, import.meta.url)).arrayBuffer());
const fileOf = (bytes: Uint8Array) => new File([bytes as BlobPart], "a.pdf", { type: "application/pdf" });

async function textOf(bytes: Uint8Array): Promise<string[]> {
  const file = fileOf(bytes);
  const { numPages } = await openDoc(file);
  return Promise.all(Array.from({ length: numPages }, async (_, i) => (await pageWords(file, i + 1)).text));
}

/** What the page does with words typed into Find. */
async function blackOut(bytes: Uint8Array, words: string[]) {
  const file = fileOf(bytes);
  const doc = await openDoc(file);
  const hits = await findAll(file, doc.numPages, words.map((w) => wordRule(w, true)!), undefined, undefined, true);
  const areas = await Promise.all(
    [...new Set(hits.map((h) => h.page))].map(async (page) => {
      const { width, height } = (await doc.getPage(page)).getViewport({ scale: 1 });
      return { page: page - 1, rects: hits.filter((h) => h.page === page).flatMap((h) => h.boxes.map((b) => [b.x * width, b.y * height, (b.x + b.w) * width, (b.y + b.h) * height])) };
    })
  );
  const terms = [...new Set([...hits.map((h) => h.text), ...words])];
  const out = remove_areas(bytes, JSON.stringify(areas), JSON.stringify(terms));
  const saved: Uint8Array = out.take();
  const text = await textOf(saved);
  return { hits, report: JSON.parse(out.report), saved, text: text.join("\n"), check: await leaks(saved, terms, text) };
}

/** A page of 600 by 800 with Helvetica as /F1; object 5 is free for `more`. */
function page(content: string, { resources = "", extra = "", more = [] as string[] } = {}): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> ${resources.includes("/Font") ? "" : ">>"} ${resources.replace("/Font", "")} >> ${extra} >>`,
    stream("", content),
    ...more,
  ];
  let out = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}
const stream = (dict: string, data: string) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
const look = async (bytes: Uint8Array, words = [NAME]) => leaks(bytes, words, await textOf(bytes));

for (const name of ["chrome", "word", "form", "photo", "layers"])
  test(`${name}.pdf: the words are gone and the rest is still text`, async () => {
    const bytes = await fixture(name);
    const before = await look(bytes, WORDS);
    expect(WORDS.filter((w) => !before.leaks.some((l) => l.term === w))).toEqual([]);

    const { check, text, report } = await blackOut(bytes, WORDS);
    expect(check.leaks).toEqual([]);
    expect(check.blind).toBe(false);
    expect(check.unread).toEqual([]);
    expect(check.pictures).toEqual(name === "photo" ? [1] : []);
    expect(text).toContain(name === "form" ? "Registration form" : "must stay readable");
    expect(report.files).toBe(name === "word");
  });

const drawn = (text: string) => `BT /F1 12 Tf 72 700 Td (${text}) Tj ET`;
const GROUP = "/Type /XObject /Subtype /Form /BBox [0 0 600 800] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>";
/** Places where a page keeps a word that Find does not read. */
const UNSEEN: Record<string, Uint8Array> = {
  "past the page's edge": page(`${drawn("Statement")} BT /F1 12 Tf 700 500 Td (${NAME}) Tj ET`),
  "in a pattern": page("/Pattern cs /P1 scn 0 0 600 800 re f", { resources: "/Pattern << /P1 5 0 R >>", more: [stream("/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 600 800] /XStep 600 /YStep 800 /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>", drawn(NAME))] }),
  "in a soft mask": page("/G1 gs 0 0 600 800 re f", { resources: "/ExtGState << /G1 << /SMask << /S /Luminosity /G 5 0 R >> >> >>", more: [stream(`${GROUP} /Group << /S /Transparency /CS /DeviceGray >>`, drawn(NAME))] }),
  "in a stamp, its letters set one by one": page(drawn("Statement"), { extra: "/Annots [<< /Type /Annot /Subtype /Stamp /Rect [0 0 600 800] /AP << /N 5 0 R >> >>]", more: [stream(GROUP, [...NAME].map((c, i) => `BT /F1 12 Tf 1 0 0 1 ${72 + i * 9} 300 Tm (${c}) Tj ET`).toReversed().join(" "))] }),
  "in the name of a block": page(`${drawn("Statement")} /${NAME.replace("K", "#4B")} Do`, { resources: `/XObject << /${NAME} 5 0 R >>`, more: [stream(GROUP, drawn("Hello"))] }),
  "in the details of a photo": page("q 200 0 0 100 0 0 cm /I Do Q", { resources: "/XObject << /I 5 0 R >>", more: [stream("/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode", `\u00ff\u00d8\u00ff\u00fe${NAME}`)] }),
  "in an object nothing points at": page(drawn("Statement"), { more: [`(\u00fe\u00ff${[...NAME].map((c) => `\0${c}`).join("")})`] }),
};
for (const [place, bytes] of Object.entries(UNSEEN))
  test(`a word ${place} is seen, and taken out or still named afterwards`, async () => {
    const { leaks: before } = await look(bytes);
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((l) => l.seen)).toBe(false);
    const { check } = await blackOut(bytes, [NAME]);
    expect(check.leaks.length > 0).toBe(/pattern|mask|stamp|block|photo/.test(place));
  });

test("a word is found however it is written", async () => {
  const lines = ["Kranz) Tj 60 0 Td (elmann", "Kranzel-) Tj T* (mann", "K r a n z e l m a n n", "Kran\\255zelmann", "KRANZELMANN"];
  const { hits, text, check } = await blackOut(page(lines.map((l, i) => `BT /F1 12 Tf 14 TL 72 ${700 - i * 60} Td (${l}) Tj ET`).join(" ") + drawn("").replace("()", "(Statement)").replace("72 700", "72 100")), [NAME]);
  expect(hits.length).toBe(lines.length);
  expect(text.replace(/\s/g, "")).toBe("Statement");
  expect(check.leaks).toEqual([]);
});

test("a number is found however it is grouped, and never inside a longer one when it is short", async () => {
  const lines = ["482177301195", "4821-7730-1195", "4821\\2407730\\2401195", "Rs 500 of 1500 or 1,500"];
  const { hits, check } = await blackOut(page(lines.map((l, i) => `BT /F1 12 Tf 72 ${700 - i * 60} Td (${l}) Tj ET`).join(" ")), ["4821 7730 1195"]);
  expect(hits.length).toBe(3);
  expect(check.leaks).toEqual([]);
  expect((await leaks(page(drawn("Rs 1500 or 1,500")), ["500"], [""])).leaks).toEqual([]);
  expect((await leaks(page(drawn("Rs 500")), ["500"], [""])).leaks.length).toBe(1);
});

test("an accent written as its own letter and a joined fi are the same word", async () => {
  const table = stream("", "1 beginbfchar <41> <00650301> endbfchar 1 beginbfchar <42> <FB01> endbfchar");
  const font = "/F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 5 0 R /FirstChar 65 /Widths [500 500] >> >>";
  const bytes = page("BT /F1 12 Tf 72 700 Td (Andr) Tj /F2 12 Tf (A) Tj /F1 12 Tf (BB) Tj 0 -40 Td (Gri) Tj /F2 12 Tf (B) Tj /F1 12 Tf (th) Tj ET", { resources: `/Font ${font}`, more: [table] });
  expect((await leaks(bytes, ["Andr\u00e9BB", "Grifith"], [""])).leaks.map((l) => l.term).toSorted()).toEqual(["Andr\u00e9BB", "Grifith"]);
});

test("pages with letters nobody names are listed", async () => {
  const program = "/FontDescriptor << /Type /FontDescriptor /FontName /X /Flags 4 /FontFile2 6 0 R >>";
  const wide = "/F2 << /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /X /DW 600 >>] TABLE >> >>";
  const text = "BT /F2 12 Tf 72 700 Td <000100020003000400050006> Tj ET";
  const odd = { more: [stream("", "1 beginbfrange <0001> <0006> <E001> endbfrange"), stream("", "")] };
  expect((await leaks(page(text, { resources: `/Font ${wide.replace("TABLE", "")}` }), [NAME], [""])).unread).toEqual([1]);
  expect((await leaks(page(text, { resources: `/Font ${wide.replace("TABLE", "/ToUnicode 5 0 R")}`, ...odd }), [NAME], [""])).unread).toEqual([1]);
  // one table says "Xxxx", the other the word itself
  const wrong = `/F2 << /Type /Font /Subtype /Type1 /BaseFont /X /Encoding /WinAnsiEncoding /ToUnicode 5 0 R >> >>`;
  const both = await leaks(page(`BT /F2 12 Tf 72 700 Td (${NAME}) Tj ET`, { resources: `/Font ${wrong}`, more: [stream("", "1 beginbfrange <41> <7A> <0061> endbfrange".replace("<0061>", "<0391>"))] }), [NAME], [""]);
  expect(both.unread).toEqual([1]);
  expect(both.leaks.length).toBe(1);
  // letters without a name in a font of shapes, and a font whose program says nothing
  const shapes = "/F2 << /Type /Font /Subtype /Type3 /FontMatrix [0.001 0 0 0.001 0 0] /FontBBox [0 0 1000 1000] /FirstChar 65 /Widths [600 600 600] /CharProcs << /g1 5 0 R /g2 5 0 R /g3 5 0 R >> /Encoding << /Differences [65 /g1 /g2 /g3] >> >> >>";
  expect((await leaks(page("BT /F2 12 Tf 72 700 Td (ABC) Tj ET", { resources: `/Font ${shapes}`, more: [stream("", "600 0 d0 0 0 500 500 re f")] }), [NAME], [""])).unread).toEqual([1]);
  expect((await leaks(page("BT /F2 12 Tf 72 700 Td (ABC) Tj ET", { resources: `/Font /F2 << /Type /Font /Subtype /TrueType /BaseFont /X ${program} >> >>`, more: ["null", stream("/Length1 0", "")] }), [NAME], [""])).unread).toEqual([1]);
});
