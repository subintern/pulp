// "Black out parts" without a browser: what gets marked, the black over it, and the
// check of the saved file. The people, addresses and numbers are invented.

import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, test } from "bun:test";
import { allBlack, blackBoxes, marksKey, pixelsOf, waitsForBlack, type Mark } from "@/lib/marks";
import { setPdfjs } from "@/lib/pdf";
import { onlyPictures, pack, PHOTO, picturePdf, sharpness, type Saved } from "@/lib/picture-pdf";
import { findAll, wordRule } from "@/lib/text";
import { loadHeadlessPdfjs, openPdf } from "./pdf-runtime.ts";
import { pdfToImages, redactPdf } from "./raster-ops.ts";

setPdfjs(loadHeadlessPdfjs());

const SIZE: [number, number] = [600, 800];
const fileOf = (bytes: Uint8Array | string) => new File([bytes as BlobPart], "a.pdf", { type: "application/pdf" });

/** How wide the letters of Liberation Sans are, from the space on. */
const WIDTHS =
  "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584";
const FONT = Buffer.from(await Bun.file(new URL("../../public/pdf-text/faces/LiberationSans-Regular.ttf.z", import.meta.url)).arrayBuffer()).toString("latin1");

const stream = (content: string, dict = "") => `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`;

/** A page of 600 by 800 with Liberation Sans as /F1. `more`: further objects, from number 8 on, and what names them. */
function page(content: string, more: { turn?: number; page?: string; fonts?: string; resources?: string; objects?: string[] } = {}): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /Rotate ${more.turn ?? 0} /MediaBox [0 0 600 800] /Contents 4 0 R ${more.page ?? ""} /Resources << /Font << /F1 5 0 R ${more.fonts ?? ""} >> ${more.resources ?? ""} >> >>`,
    stream(content),
    `<< /Type /Font /Subtype /TrueType /BaseFont /LiberationSans /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${WIDTHS}] /FontDescriptor 6 0 R >>`,
    "<< /Type /FontDescriptor /FontName /LiberationSans /Flags 32 /FontBBox [-543 -303 1301 979] /ItalicAngle 0 /Ascent 905 /Descent -212 /CapHeight 729 /StemV 80 /FontFile2 7 0 R >>",
    `<< /Length ${FONT.length} /Filter /FlateDecode >>\nstream\n${FONT}\nendstream`,
    ...(more.objects ?? []),
  ];
  let out = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

const found = async (bytes: Uint8Array, words: string) =>
  (await findAll(fileOf(bytes), 1, [wordRule(words, true)!], undefined, undefined, true)).map((h, id): Mark => ({ id, page: 1, boxes: h.boxes, text: h.text, from: "x", on: true }));

const mark = (id: number, x: number, w: number, more: Partial<Mark> = {}): Mark => ({ id, page: 1, boxes: [{ x: x / 600, y: 0.5, w: w / 600, h: 14 / 800 }], text: "", from: "x", on: true, ...more });

test("marks belong to the file: it waits for them whichever tool is open", () => {
  const [file, other] = [fileOf("a"), fileOf("b")];
  const kept = new Map<string, unknown>([[marksKey(file), [mark(1, 50, 60)]]]);
  expect(waitsForBlack(kept, file)).toBe(true);
  expect(waitsForBlack(kept, other)).toBe(false);
  kept.set(marksKey(file), [mark(1, 50, 60, { on: false })]);
  expect(waitsForBlack(kept, file)).toBe(false);
});

// HIDE makes the letters after it invisible: what is left on the page is only the marked word
const LINES: Record<string, string> = {
  "in a line with wide gaps": "BT /F1 12 Tf 72 700 Td HIDE [(Write to) -500] TJ SHOW (ida.example@mail.example) Tj HIDE [-4000 (today.)] TJ ET",
  "set letter by letter": `BT /F1 16 Tf 1 0 0 1 72 700 Tm HIDE (Offer for ) Tj SHOW ${[..."ida.example@mail.example"].map((c) => `(${c}) Tj 14 0 Td`).join(" ")} HIDE (today) Tj ET`,
  "in letters set apart": "BT /F1 12 Tf 3 Tc 5 Tw 72 700 Td HIDE (Write to ) Tj SHOW (ida.example@mail.example) Tj HIDE ( today, please.) Tj ET",
  "with kerning and narrowed letters": "q .5 0 0 .5 0 0 cm BT /F1 24 Tf 70 Tz 144 1400 Td HIDE (Write to ) Tj SHOW [(ida.) 120 (example@m) -90 (ail.example)] TJ HIDE [-900 (today.)] TJ ET Q",
  "up the side of the page": "BT /F1 12 Tf 0 1 -1 0 60 300 Tm HIDE (Write to ) Tj SHOW (ida.example@mail.example) Tj HIDE ( today.) Tj ET",
};
/** Liberation Sans again as /F2, its letters below each other. */
const BELOW = {
  fonts: "/F2 8 0 R",
  objects: [
    "<< /Type /Font /Subtype /Type0 /BaseFont /LiberationSans /Encoding /Identity-V /DescendantFonts [9 0 R] /ToUnicode 10 0 R >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /LiberationSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R /DW 556 /CIDToGIDMap /Identity >>",
    stream("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0003> <0061> <0020> endbfrange endcmap end end"),
  ],
};
const below = (words: string) => `<${[...words].map((c) => (c.charCodeAt(0) - 29).toString(16).padStart(4, "0")).join("")}> Tj`;
LINES["below each other"] = `BT /F2 12 Tf 300 700 Td HIDE ${below("Write to ")} SHOW ${below("ida.example")} ${below("@mail.example")} HIDE ${below(" today.")} ET`;

for (const [how, line] of Object.entries(LINES))
  test(`the black covers every letter ${how}`, async () => {
    const marks = await found(page(line.replaceAll("HIDE", "0 Tr").replaceAll("SHOW", "0 Tr"), BELOW), "ida.example@mail.example");
    expect(marks.length).toBe(1);
    const boxes = blackBoxes(marks, SIZE);
    // no wider than the margin and one step on either side
    const long = Math.max(...boxes.map((b) => Math.max(b.w * 600, b.h * 800)));
    const [only] = await pdfToImages(page(line.replaceAll("HIDE", "3 Tr").replaceAll("SHOW", "0 Tr"), BELOW), { format: "png", dpi: 144 });
    const canvas = createCanvas(1200, 1600);
    const g = canvas.getContext("2d");
    g.drawImage(await loadImage(Buffer.from(only!.bytes)), 0, 0);
    const ink = () => {
      const { data } = g.getImageData(0, 0, 1200, 1600);
      let [x0, y0, x1, y1] = [1200, 1600, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 250) continue;
        const [x, y] = [(i / 4) % 1200, Math.floor(i / 4 / 1200)];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      return Math.max(x1 - x0, y1 - y0) / 2;
    };
    const word = ink();
    expect(word).toBeGreaterThan(60);
    expect(long).toBeLessThan(word + 70);
    g.fillStyle = "#fff";
    for (const b of boxes) g.fillRect(...pixelsOf(b, 1200, 1600));
    expect(ink()).toBeLessThanOrEqual(0);
  });

for (const turn of [0, 90, 180, 270])
  test(`pulp redact covers words in several pieces on a page turned by ${turn}`, async () => {
    // nothing else is on the page, so nothing but the black may be left
    const bytes = page("BT /F1 12 Tf 150 500 Td (Kranz) Tj (elmann, 4821) Tj 90 0 Td (7730 1195) Tj ET", { turn });
    const black = await redactPdf(bytes, { matches: ["kranzelmann, 4821 7730 1195"] });
    expect(black.redactions).toBe(1);
    const dark = async (pdf: Uint8Array) => {
      const image = await loadImage(Buffer.from((await pdfToImages(pdf, { dpi: 72 }))[0]!.bytes));
      const g = createCanvas(image.width, image.height).getContext("2d");
      g.drawImage(image, 0, 0);
      const { data } = g.getImageData(0, 0, image.width, image.height);
      return Array.from({ length: data.length / 4 }, (_, i) => data[i * 4]!);
    };
    const [before, after] = [await dark(bytes), await dark(black.bytes)];
    expect(before.some((v) => v < 100)).toBe(true);
    expect(before.every((v, i) => v > 200 || after[i]! < 80)).toBe(true);
  });

test("pieces that overlap are marked as far as the longest of them reaches", async () => {
  const [mark] = await found(page("BT /F1 20 Tf 72 600 Td (\\(CONFIDENTIAL\\)) Tj ET BT /F1 20 Tf 85 602 Td (1) Tj ET"), "CONFIDENTIAL1");
  const alone = (await found(page("BT /F1 20 Tf 72 600 Td (\\(CONFIDENTIAL\\)) Tj ET"), "CONFIDENTIAL"))[0]!.boxes[0]!;
  expect(mark!.boxes.length).toBe(1);
  const [box] = mark!.boxes;
  expect(box!.x + box!.w).toBeGreaterThanOrEqual(alone.x + alone.w);
  expect(box!.y + box!.h).toBeGreaterThanOrEqual(alone.y + alone.h);
  expect(box!.y).toBeLessThan(alone.y);
});

test("words beside the page are not counted: its picture does not show them", async () => {
  expect((await found(page("BT /F1 12 Tf 72 700 Td (Kranzelmann) Tj ET", stamp("BT /F1 12 Tf 900 5 Td (Kranzelmann) Tj ET")), "Kranzelmann")).length).toBe(1);
});

test("pulp redact stops when one of the words is nowhere", async () => {
  const bytes = page("BT /F1 12 Tf 150 500 Td (Kranzelmann) Tj ET");
  await expect(redactPdf(bytes, { matches: ["Kranzelmann", "4821 7730 1195"] })).rejects.toThrow("4821 7730 1195");
});

test("the length of a box does not tell the name, and touching marks are one box", () => {
  const long = (w: number) => blackBoxes([mark(1, 100, w)], SIZE)[0]!.w * 600;
  expect(long(52)).toBeCloseTo(long(68), 6);
  const boxes = blackBoxes([mark(1, 100, 80), mark(2, 127, 50), mark(3, 184, 40), mark(4, 400, 40)], SIZE);
  expect(boxes.map((b) => b.of)).toEqual([[1, 2, 3], [4]]);
  // at the right edge it grows to the left
  const [edge] = blackBoxes([mark(1, 570, 25)], SIZE);
  expect(edge!.x + edge!.w).toBeLessThanOrEqual(1);
  expect(edge!.x * 600).toBeLessThan(570);
  // a drawn box stays as it is
  const drawn = mark(1, 100, 80, { from: undefined });
  expect(blackBoxes([drawn], SIZE)).toEqual([{ ...drawn.boxes[0]!, of: [1] }]);
});

/** Red with white letters and a box over some of them unless `open`; as a photo with a grain all over. */
function drawing({ open = false, photo = false } = {}) {
  const canvas = createCanvas(800, 400);
  const g = canvas.getContext("2d");
  g.fillStyle = "#ff0000";
  g.fillRect(0, 0, 800, 400);
  g.fillStyle = "#fff";
  g.font = "40px sans-serif";
  for (let y = 30; y < 400; y += 41) g.fillText("WMWMWMWMWMWMWMWMWMW", 3, y);
  if (photo) {
    const all = g.getImageData(0, 0, 800, 400);
    for (let i = 0; i < all.data.length; i++) if (i % 4 < 3) all.data[i] = Math.abs(all.data[i]! - ((i * 7919) % 13));
    g.putImageData(all, 0, 0);
  }
  g.fillStyle = "#000";
  if (!open) g.fillRect(...pixelsOf(BOX, 800, 400));
  return canvas;
}
const BOX = { x: 0.111, y: 0.123, w: 0.333, h: 0.123 };
const packed = async (canvas: ReturnType<typeof drawing>, jpeg = new Uint8Array(canvas.toBuffer("image/jpeg", PHOTO))) => {
  const g = canvas.getContext("2d");
  return { ...(await pack(g as unknown as Parameters<typeof pack>[0], canvas.width, canvas.height, async () => jpeg)), width: canvas.width / 2, height: canvas.height / 2 };
};

test("a box is read back as black from the saved picture, and one that is not there is noticed", async () => {
  const clear = createCanvas(800, 400).getContext("2d");
  const black = (saved: Saved) =>
    allBlack(saved, [BOX], async (jpeg) => {
      const g = createCanvas(800, 400).getContext("2d");
      g.drawImage(await loadImage(Buffer.from(jpeg)), 0, 0);
      return g;
    });
  // a phone without memory left draws nothing
  await expect(onlyPictures(picturePdf([await packed(drawing({ photo: true }))]), (saved) => allBlack(saved, [BOX], async () => clear))).rejects.toThrow();
  for (const photo of [false, true]) {
    const picture = await packed(drawing({ photo }));
    expect(picture.kind).toBe(photo ? "photo" : "colour");
    expect(await onlyPictures(picturePdf([picture]), black)).toBe(1);
    await expect(onlyPictures(picturePdf([await packed(drawing({ photo, open: true }))]), black)).rejects.toThrow();
  }
});

test("the new file opens, and holds pictures and nothing else", async () => {
  const file = picturePdf([await packed(drawing()), await packed(drawing({ photo: true }))]);
  expect(await onlyPictures(file, () => true)).toBe(2);
  const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
  expect(doc.numPages).toBe(2);
  expect((await doc.getPage(2)).view).toEqual([0, 0, 400, 200]);
  expect((await doc.getMetadata()).metadata).toBeNull();
  await doc.destroy();
});

test("anything else in the file is refused", async () => {
  const textOf = async (file: Blob) => Buffer.from(await file.arrayBuffer()).toString("latin1");
  const refused = (text: string) => expect(onlyPictures(new Blob([Uint8Array.from(Buffer.from(text, "latin1"))]), () => true)).rejects.toThrow();
  const photo = drawing({ photo: true });
  const jpeg = new Uint8Array(photo.toBuffer("image/jpeg", PHOTO));
  const good = await textOf(picturePdf([await packed(photo, jpeg)]));
  const cut = (a: string, b: string) => {
    expect(good).toContain(a);
    return good.replace(a, () => b);
  };
  await refused(`${good}% Kranzelmann`); // behind the end, as a second version would be
  await refused(good + good);
  await refused(cut("xref\n", "7 0 obj\n(Kranzelmann)\nendobj\nxref\n"));
  await refused(cut("/Root 1 0 R", "/Root 1 0 R /Info 7 0 R"));
  await refused(cut("/Pages 2 0 R", "/Pages 2 0 R /Metadata 7 0 R"));
  await refused(cut("/Contents 4 0 R", "/Contents 4 0 R /Annots [7 0 R]"));
  await refused(cut("/P Do", "/P Do (Kranzelmann) Tj"));
  await refused(cut("/Kids [3 0 R]", "/Kids [3 0 R 3 0 R]"));
  await refused(cut("%PDF-1.4\n", "%PDF-1.4\n% Kranzelmann\n"));
  // a note in the picture is left out when the file is made, and refused when it is there
  const note = [0xff, 0xfe, 0, 5, 0x41, 0x62, 0x63];
  const noted = Uint8Array.from([...jpeg.subarray(0, 2), ...note, ...jpeg.subarray(2)]);
  expect(await textOf(picturePdf([await packed(photo, noted)]))).toBe(good);
  // a file whose numbers are all right, but its picture carries something else along
  const picture = await packed(drawing());
  const bytes = new Uint8Array(await picture.data.arrayBuffer());
  const withData = async (data: Uint8Array, kind: "photo" | "colour") => refused(await textOf(picturePdf([{ ...picture, kind, data: new Blob([data as BlobPart]) }])));
  await withData(noted, "photo");
  await withData(Uint8Array.from([...bytes, ...note]), "colour");
  await withData(bytes.subarray(0, -9), "colour");
  await refused((await textOf(picturePdf([picture]))).replace("/Height 400", "/Height 300"));
});

/** A stamp over the line at 500 points. */
const stamp = (look: string) => ({
  page: "/Annots [8 0 R]",
  objects: ["<< /Type /Annot /Subtype /Stamp /Rect [72 480 372 516] /F 4 /AP << /N 9 0 R >> >>", stream(look, "/Type /XObject /Subtype /Form /BBox [0 0 150 18] /Resources << /Font << /F1 5 0 R >> >>")],
});

test("the finished picture, drawn again, is black in the boxes and has nothing of the word around them", async () => {
  const letter = (mode: number) => {
    const line = (before: string, after: string) => `BT /F1 12 Tf 0 Tr (${before}) Tj ${mode} Tr (Kranzelmann) Tj 0 Tr (${after}) Tj ET`;
    return page(`1 0 0 1 72 700 cm ${line("Dear Mr ", ", we send you the offer")} 1 0 0 1 0 -40 cm ${line("Offer for ", "")}`, stamp(`1 0 0 1 4 5 cm ${line("Seen by ", "")}`));
  };
  const marks = await found(letter(0), "Kranzelmann");
  expect(marks.length).toBe(3);
  const boxes = blackBoxes(marks, SIZE).map((b) => pixelsOf(b, 1200, 1600));
  const drawn = async (bytes: Uint8Array) => {
    const canvas = createCanvas(1200, 1600);
    canvas.getContext("2d").drawImage(await loadImage(Buffer.from((await pdfToImages(bytes, { dpi: 144 }))[0]!.bytes)), 0, 0);
    return canvas;
  };
  const canvas = await drawn(letter(0));
  const g = canvas.getContext("2d");
  g.fillStyle = "#000";
  for (const b of boxes) g.fillRect(...b);
  const picture = await packed(canvas);
  expect(picture.kind).toBe("grey");
  const [seen, without] = [await drawn(new Uint8Array(await picturePdf([picture]).arrayBuffer())), await drawn(letter(3))].map((c) => c.getContext("2d").getImageData(0, 0, 1200, 1600).data);
  const wrong: string[] = [];
  for (let i = 0; i < seen!.length; i += 4) {
    const [x, y] = [(i / 4) % 1200, Math.floor(i / 4 / 1200)];
    const inside = boxes.some(([l, t, w, h]) => x >= l && x < l + w && y >= t && y < t + h);
    if (inside ? seen![i]! > 8 : Math.abs(seen![i]! - without![i]!) > 30) wrong.push(`${x},${y}`);
  }
  expect(wrong).toEqual([]);
});

test("the black grows over free space, and over another word only when it has to", async () => {
  const wide = (text: string) => ([...text].reduce((sum, c) => sum + Number(WIDTHS.split(" ")[c.charCodeAt(0) - 32]), 0) * 12) / 1000;
  const boxOf = async (line: string) => {
    const [box] = blackBoxes(await found(page(`BT /F1 12 Tf 72 700 Td (${line}) Tj ET`), "Kranzelmann"), SIZE);
    return [box!.x * 600 - 72, (box!.x + box!.w) * 600 - 72];
  };
  // free behind it: the word before stays whole
  expect((await boxOf("Offer for Kranzelmann"))[0]).toBeGreaterThan(wide("Offer for"));
  // free before it: the word behind stays whole
  const [from, to] = await boxOf("                Kranzelmann today");
  expect(to).toBeLessThan(wide("                Kranzelmann "));
  expect(to! - from!).toBeGreaterThan(wide("Kranzelmann") + 5);
  // no room on either side: the word before stays whole, the one behind gives way
  expect((await boxOf("for Kranzelmann today"))[0]).toBeGreaterThan(wide("for"));
  expect((await boxOf("ida.Kranzelmann@mail.example"))[0]).toBeGreaterThan(wide("ida"));
});

test("a word in a pattern is found, with all that is painted with it", async () => {
  const pattern = (paint: string) =>
    page(`/Pattern cs /P1 scn ${paint} 0 g 72 100 50 50 re f`, {
      resources: "/Pattern << /P1 8 0 R >>",
      objects: [stream("BT /F1 12 Tf 4 5 Td (Kranzelmann) Tj ET", "/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 90 20] /XStep 90 /YStep 20 /Resources << /Font << /F1 5 0 R >> >>")],
    });
  const hits = async (paint: string) => findAll(fileOf(pattern(paint)), 1, [wordRule("Kranzelmann", true)!], undefined, undefined, true);
  const [hit, ...rest] = await hits("60 400 300 200 re f");
  expect(rest).toEqual([]);
  expect(hit!.pattern).toBe(true);
  const [box] = blackBoxes([{ id: 1, from: "x", boxes: hit!.boxes }], SIZE);
  expect([box!.x * 600, box!.y * 800, box!.w * 600, box!.h * 800].map(Math.round)).toEqual([60, 200, 300, 200]);
  // letters filled with it have no area pulp can tell: only the word is named
  const sale = "BT /F1 90 Tf 60 400 Td (Sale) Tj ET";
  expect((await hits(sale)).map((h) => h.boxes)).toEqual([[]]);
  // and pulp redact does not say it is done
  await expect(redactPdf(pattern(sale), { matches: ["Kranzelmann"] })).rejects.toThrow('"Kranzelmann" stands on page 1');
});

test("a page is drawn with 200 dpi, a card finer, a wall plan no larger than a phone can draw", () => {
  expect(sharpness([595, 842]) * 72).toBeCloseTo(200, 6);
  expect(sharpness([243, 153]) * 72).toBeGreaterThan(400);
  const plan = sharpness([2384, 3370]);
  expect(2384 * plan * 3370 * plan).toBeLessThan(4096 * 4096);
});

test("a word is found however it is written", async () => {
  const lines = ["Kranz) Tj 60 0 Td (elmann", "Kranzel-) Tj T* (mann", "K r a n z e l m a n n", "Kran\\255zelmann", "KRANZELMANN"];
  expect((await found(page(lines.map((l, i) => `BT /F1 12 Tf 14 TL 72 ${700 - i * 60} Td (${l}) Tj ET`).join(" ")), "Kranzelmann")).length).toBe(lines.length);
  expect((await found(page("BT /F1 12 Tf 72 700 Td (Mr M E H T A, Mehta, Mehtab) Tj ET"), "Mehta")).map((m) => m.text)).toEqual(["M E H T A", "Mehta", "Mehta"]);
});

test("short names are found with any apostrophe or hyphen, and broken at the end of a line", () => {
  const all = (name: string, text: string) => [...text.matchAll(wordRule(name, true)!.regex)].map((m) => m[0]);
  expect(all("D'Cruz", "Ms D\u2019Cruz, D'Cruz")).toEqual(["D\u2019Cruz", "D'Cruz"]);
  expect(all("O\u2019Neil", "O'Neil")).toEqual(["O'Neil"]);
  expect(all("Li-Wu", "Li\u2011Wu, Li-\nWu, Li Wu")).toEqual(["Li\u2011Wu", "Li-\nWu"]);
  expect(all("Verma", "Ver-\nma and Verma, Ver\nma")).toEqual(["Ver-\nma", "Verma"]);
});

for (const { name, extra, pen } of [
  { name: "scaled PDF units", extra: "/UserUnit 4 /CropBox [40 400 300 540]", pen: "" },
  { name: "thick outlines", extra: "", pen: "24 w 2 Tr" },
]) test(`the saved picture does not depend on the covered word with ${name}`, async () => {
  const result = async (word: string) => {
    const input = page(`BT /F1 28 Tf ${pen} 100 470 Td (${word}) Tj ET`, { page: extra });
    return (await redactPdf(input, { matches: [word] })).bytes;
  };
  // Same letters and advance, different ink at both ends.
  expect(Buffer.compare(await result("SECRET"), await result("RESECT"))).toBe(0);
});

test("a number is found however it is grouped", async () => {
  const lines = ["482177301195", "4821-7730-1195", "4821\\2407730\\2401195", "Rs 500 of 1500 or 1,500"];
  expect((await found(page(lines.map((l, i) => `BT /F1 12 Tf 72 ${700 - i * 60} Td (${l}) Tj ET`).join(" ")), "4821 7730 1195")).length).toBe(3);
});
