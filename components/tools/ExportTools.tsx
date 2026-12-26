"use client";

// PDF in, something else out: pictures, Word, Excel or plain text.

import type { ReactNode } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { ToolRow } from "@/components/Finder";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note, Segment } from "@/components/ui";
import { baseName, fileId } from "@/lib/files";
import { engine, type JobContext } from "@/lib/engine";
import { encodeCanvas, openDoc, rasterPage, textless } from "@/lib/doc";
import { loadDocx, loadXLSX } from "@/lib/office";
import { loadScript } from "@/lib/cdn";
import { Say } from "@/lib/say";
import { tableOf, type Column } from "@/lib/spreadsheet";
import { lineText, pageLines, pagesOf, pageWords, plainText } from "@/lib/text";
import { tool } from "@/lib/tools";

function NoText({ info }: { info: Ready["info"] }) {
  if (!info || info.hasText) return null;
  return (
    <div className="grid gap-3">
      <Note>pulp finds no text to take out here, or only a stamp or page number. If the pages are pictures of text, this can read them:</Note>
      <ToolRow card tool={tool("ocr")} />
    </div>
  );
}

/** What an export made, and the text of each page as the PDF holds it. */
interface Made {
  output: File;
  title: string;
  text?: string;
  note?: string;
  texts: string[];
}

/** The pages that gave no text, or letters nobody can read, and the tool that reads them from the picture. */
function unread(texts: string[]): ReactNode {
  const pages = texts.map((_, i) => i + 1);
  const bare = pages.filter((n) => textless(texts, n - 1));
  // a font that does not say which letters it holds gives control and private characters
  const odd = pages.filter((n) => !bare.includes(n) && (texts[n - 1].match(/[\0-\x08\x0e-\x1f\x7f-\x9f\ue000-\uf8ff\ufffd]/g)?.length ?? 0) > texts[n - 1].length * 0.1); // eslint-disable-line no-control-regex
  if (!bare.length && !odd.length) return null;
  return (
    <>
      {bare.length > 0 && `There is little or no text on ${pagesOf(bare)}. If you see more there, it is a picture. `}
      {odd.length > 0 && `The PDF does not say which letters are on ${pagesOf(odd)}, so the text from there is wrong or has gaps. `}
      This tool reads pages the way you see them:
      <span className="mt-3 block">
        <ToolRow card tool={tool("ocr")} />
      </span>
    </>
  );
}

// --- pictures ---

const DPI = { 144: 2, 300: 4.17, 500: 6.94, 600: 8.33 };

/** Write the dpi into a new JPG or PNG. Browsers leave it out, and print programs then guess the size. */
function withDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(0) === 0xffd8ffe0) {
    // JFIF header: unit 1 is dots per inch, then across and down
    view.setUint8(13, 1);
    view.setUint16(14, dpi);
    view.setUint16(16, dpi);
    return bytes;
  }
  if (view.getUint32(0) !== 0x89504e47) return bytes;
  // PNG: a pHYs chunk right behind the header, in dots per metre
  const chunk = new DataView(new ArrayBuffer(21));
  chunk.setUint32(0, 9);
  chunk.setUint32(4, 0x70485973);
  chunk.setUint32(8, Math.round(dpi / 0.0254));
  chunk.setUint32(12, Math.round(dpi / 0.0254));
  chunk.setUint8(16, 1);
  let crc = -1;
  for (let i = 4; i < 17; i++) {
    crc ^= chunk.getUint8(i);
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.setInt32(17, ~crc);
  const out = new Uint8Array(bytes.length + 21);
  out.set(bytes.subarray(0, 33));
  out.set(new Uint8Array(chunk.buffer), 33);
  out.set(bytes.subarray(33), 54);
  return out;
}

export function PdfToImagesTool() {
  return <Workspace slug="pdf-to-images">{(r) => <PdfToImages {...r} />}</Workspace>;
}

function PdfToImages({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [type, setType] = useKept<"jpeg" | "png">("img.type", "jpeg");
  const [dpi, setDpi] = useKept<keyof typeof DPI>("img.dpi", 144);
  const run = () =>
    job.start(async (ctx) => {
      const doc = await openDoc(file);
      const ext = type === "png" ? "png" : "jpg";
      const width = String(doc.numPages).length;
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const lower = (e: unknown) => {
          throw dpi !== 144 && e instanceof Say ? new Say(`Page ${n} is too large for this browser at ${dpi} dpi. Choose a lower sharpness.`) : e;
        };
        ctx.signal.throwIfAborted();
        ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
        const canvas = await rasterPage(doc, n, { scale: DPI[dpi] }).catch(lower);
        const bytes = await encodeCanvas(canvas, `image/${type}`, 0.92).catch(lower);
        canvas.width = canvas.height = 0; // Safari is slow to free the pixels of a canvas nobody holds
        files.push({ name: `${baseName(file.name)}-page-${String(n).padStart(width, "0")}.${ext}`, bytes: withDpi(bytes, dpi) });
      }
      const output =
        files.length === 1
          ? new File([files[0].bytes as BlobPart], files[0].name, { type: `image/${type}` })
          : new File([(await engine("zip", { files }, ctx.signal)) as BlobPart], `${baseName(file.name)}-pages.zip`, { type: "application/zip" });
      ctx.signal.throwIfAborted();
      desk.finish({ slug: "pdf-to-images", title: files.length === 1 ? "One picture, ready" : `${files.length} pictures, ready`, output });
    });
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={info && info.pages > 1 ? `Make ${info.pages} pictures` : "Make the picture"} onRun={run} />}>
      <PanelHead slug="pdf-to-images" />
      <Segment label="Format" value={type} options={[{ value: "jpeg", label: "JPG" }, { value: "png", label: "PNG" }]} onChange={setType} />
      <Segment label="Sharpness, in dpi" value={dpi} options={([144, 300, 500, 600] as const).map((d) => ({ value: d, label: d }))} onChange={setDpi} />
      <Note>{dpi === 144 ? "Sharp on any screen." : dpi === 300 ? "What print shops ask for." : "For large prints. Files get big and pages take longer."}</Note>
    </Layout>
  );
}

// --- word ---

export function PdfToWordTool() {
  return <Workspace slug="pdf-to-word">{(r) => <Export {...r} slug="pdf-to-word" label="Make the Word file" note="You get the text line by line, one page break per page. Pictures and layout stay behind." make={toWord} />}</Workspace>;
}

async function toWord(file: File, ctx: JobContext): Promise<Made> {
  ctx.progress("Loading the Word writer");
  const docx = await loadDocx();
  const doc = await openDoc(file);
  const paras: unknown[] = [];
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    texts.push((await pageWords(file, n)).text);
    for (const line of await pageLines(file, n)) paras.push(new docx.Paragraph({ children: [new docx.TextRun(lineText(line))] }));
    if (n < doc.numPages) paras.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
  }
  const blob: Blob = await docx.Packer.toBlob(new docx.Document({ sections: [{ children: paras }] }));
  return { output: new File([blob], `${baseName(file.name)}.docx`, { type: blob.type }), title: "Your Word file is ready", texts };
}

// --- excel ---

export function PdfToExcelTool() {
  return <Workspace slug="pdf-to-excel">{(r) => <Export {...r} slug="pdf-to-excel" label="Make the Excel file" note="One sheet per page. Works best when the page is already a table." make={toExcel} />}</Workspace>;
}

/** How an amount is written: 102,345.00, or 1,02,345.00 when the PDF does it that way. */
function format(v: number, indian: boolean): string {
  if (!indian || Math.abs(v) < 1e5) return "#,##0.00";
  return Math.abs(v) < 1e7 ? "##\\,##\\,##0.00" : "##\\,##\\,##\\,##0.00";
}

async function toExcel(file: File, ctx: JobContext): Promise<Made> {
  ctx.progress("Loading the Excel writer");
  const XLSX = await loadXLSX();
  const doc = await openDoc(file);
  const book = XLSX.utils.book_new();
  let columns: Column[] = [];
  let digits = false;
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    texts.push((await pageWords(file, n)).text);
    const table = tableOf(await pageLines(file, n, true), columns);
    columns = table.columns;
    const rows = table.rows.map((row) => row.map((v) => (typeof v === "object" ? { t: "n", v: v.v, z: format(v.v, v.indian) } : v)));
    const sheet = XLSX.utils.aoa_to_sheet(rows.length ? rows : [[""]]);
    // an amount that does not fit its column shows as ####
    const wide = columns.map(() => 8);
    for (const row of table.rows) {
      if (Object.keys(row).length < 2) continue; // a title may run on over the next cells
      row.forEach((v, i) => (wide[i] = Math.max(wide[i], Math.min(40, (typeof v === "object" ? v.v.toFixed(2).length * 1.3 : (v ?? "").length) + 2))));
    }
    sheet["!cols"] = wide.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, `Page ${n}`);
    digits ||= columns.some((c) => c.figure);
  }
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return {
    output: new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], `${baseName(file.name)}.xlsx`, { type }),
    title: doc.numPages === 1 ? "Your sheet is ready" : `${doc.numPages} sheets, ready`,
    note: digits ? "Compare the columns with the PDF before you rely on them. Amounts with two decimals are numbers where their format is clear. Everything else is text, and a sum skips it." : undefined,
    texts,
  };
}

// --- plain text ---

export function ExtractTextTool() {
  return <Workspace slug="extract-text">{(r) => <Export {...r} slug="extract-text" label="Get the text" make={toText} />}</Workspace>;
}

function textFile(file: File, pages: string[]) {
  const text = pages.length === 1 ? pages[0] : pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join("\n\n");
  return { text, output: new File([text], `${baseName(file.name)}.txt`, { type: "text/plain" }) };
}

async function toText(file: File, ctx: JobContext): Promise<Made> {
  const doc = await openDoc(file);
  const pages: string[] = [];
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    texts.push((await pageWords(file, n)).text);
    pages.push(await plainText(file, n));
  }
  const words = pages.join(" ").split(/\s+/).filter(Boolean).length;
  return { ...textFile(file, pages), title: `${words.toLocaleString("en")} words`, texts };
}

function Export({ file, info, slug, label, note, make }: Ready & { slug: string; label: string; note?: string; make: (file: File, ctx: JobContext) => Promise<Made> }) {
  const desk = useDesk();
  const job = useJob();
  const empty = info !== null && !info.hasText;
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={label} disabled={empty} onRun={() => job.start(async (ctx) => {
      const { texts, note: said, ...made } = await make(file, ctx);
      ctx.signal.throwIfAborted();
      const missing = unread(texts);
      desk.finish({ slug, ...made, note: missing ? <>{said && <span className="mb-3 block">{said}</span>}{missing}</> : said });
    })} />}>
      <PanelHead slug={slug} />
      {!empty && note && <Note>{note}</Note>}
      <NoText info={info} />
    </Layout>
  );
}

// --- reading scans ---

const TESSERACT = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js";

interface Reader {
  recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<unknown>;
}
type Logger = (m: { status: string; progress: number }) => void;
interface Tesseract {
  createWorker: (lang: string, engine: number, options: {
    logger: Logger; workerPath: string; workerBlobURL: boolean; corePath: string; langPath: string; cacheMethod: string;
    errorHandler: (reason: unknown) => void;
  }) => Promise<Reader>;
}

// Tesseract normally imports worker code and language data from the CDN itself,
// outside the script tag's integrity check. Verify them before starting it.
async function startReader(signal: AbortSignal, logger: Logger) {
  const asset = async (path: string, hash: string) => {
    const res = await fetch(`https://cdn.jsdelivr.net/npm/${path}`, { signal, integrity: `sha256-${hash}`, referrerPolicy: "no-referrer" });
    if (!res.ok) throw new Error("Failed to load the reader");
    return res.blob();
  };
  const [tesseract, worker, core, english] = await Promise.all([
    loadScript<Tesseract>(TESSERACT, "Tesseract", "sha256-vjl+kD8mGZ1Ci1KOjYNM3KgGT5XIIGj6NOyMTTT9nek="),
    asset("tesseract.js@5.1.0/dist/worker.min.js", "K8yI77iX5qOVF6BTJbleFaWeK64cdN7j3q+1pWrvhG8="),
    asset("tesseract.js-core@5.1.0/tesseract-core-simd-lstm.wasm.js", "GHl+75a6t4djbEC1PvqkRc9cocl6vXNcT9jcPQNlKVk="),
    asset("@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz", "RbTLNGckrBd08cNvQvGCuIe82yjr5j5v/5CsQfP8/5E="),
  ]);
  signal.throwIfAborted();
  const workerPath = URL.createObjectURL(worker);
  const corePath = URL.createObjectURL(core);
  const langPath = URL.createObjectURL(english);
  try {
    // Tesseract appends a filename to langPath and tests corePath for a .js
    // suffix. Fragments let it do both without changing the verified blob URLs.
    const failure = Promise.withResolvers<never>();
    const ready = tesseract.createWorker("eng", 1, {
      logger, workerPath, workerBlobURL: false, corePath: `${corePath}#core.js`, langPath: `${langPath}#eng`,
      cacheMethod: "none", errorHandler: failure.reject,
    });
    return await Promise.race([ready, failure.promise]);
  } finally {
    URL.revokeObjectURL(workerPath);
    URL.revokeObjectURL(corePath);
    URL.revokeObjectURL(langPath);
  }
}

export function OcrTool() {
  return <Workspace slug="ocr">{(r) => <Ocr {...r} />}</Workspace>;
}

function Ocr({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  // kept page by page: an error, Cancel or a look at another tool must not lose what was read
  const [read, setRead] = useKept<{ pages: string[] }>(`ocr.${fileId(file)}`, { pages: [] });
  // the desk asks before the tab closes while a list like this holds something
  const [, setUnsaved] = useKept<string[]>(`ocr.unsaved.${fileId(file)}`, []);
  const had = read.pages.length;

  const show = (pages: string[], stopped: string) => {
    const words = pages.join(" ").split(/\s+/).filter(Boolean).length;
    desk.finish({
      slug: "ocr",
      ...textFile(file, pages),
      title: words ? `${words.toLocaleString("en")} words found` : "No words found",
      note: stopped + (words ? "Check names, numbers and amounts against the page. The reader does not know ₹ and may take it for a digit." : "") || undefined,
      onSaved: () => setUnsaved([]),
    });
  };
  const run = () =>
    job.start(async (ctx) => {
      const doc = await openDoc(file);
      const pages = [...read.pages];
      if (pages.length === doc.numPages) return show(pages, "");
      let page = pages.length + 1;
      ctx.progress("Loading the reader");
      const reader = await startReader(ctx.signal, (m) => {
        if (m.status === "recognizing text") ctx.progress(`Reading page ${page} of ${doc.numPages}`, (page - 1 + m.progress) / doc.numPages);
      });
      const stop = () => void reader.terminate();
      ctx.signal.addEventListener("abort", stop);
      let stopped = "";
      try {
        for (; page <= doc.numPages; page++) {
          ctx.signal.throwIfAborted();
          ctx.progress(`Reading page ${page} of ${doc.numPages}`, (page - 1) / doc.numPages);
          // about 2000 px across reads best; huge photo pages must not grow further
          const { width } = (await doc.getPage(page)).getViewport({ scale: 1 });
          const canvas = await rasterPage(doc, page, { scale: Math.min(3, Math.max(0.5, 2000 / width)) });
          ctx.signal.throwIfAborted();
          const { data } = await Promise.race([reader.recognize(canvas), new Promise<never>((_, no) => ctx.signal.addEventListener("abort", () => no(ctx.signal.reason)))]);
          pages.push(data.text.trim());
          setRead({ pages: [...pages] });
          if (pages.some(Boolean)) setUnsaved(["text"]);
        }
      } catch (e) {
        if (ctx.signal.aborted || !pages.length) throw e;
        stopped = `Page ${page} of ${doc.numPages} could not be read, so the text ends before it. Go back to try again from there. `;
      } finally {
        ctx.signal.removeEventListener("abort", stop);
        stop();
      }
      ctx.signal.throwIfAborted();
      show(pages, stopped);
    });
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={!had ? "Read the text" : had === info?.pages ? "Show the text again" : `Read on from page ${had + 1}`} onRun={run} />}>
      <PanelHead slug="ocr" />
      {info?.hasText && (
        <>
          <Note>This PDF already has text on at least one page. Copying it out is quicker and has no reading mistakes. Read it here for pages that are pictures.</Note>
          <ToolRow card tool={tool("extract-text")} />
        </>
      )}
      <Note>Reads printed English, line by line across the whole page, so columns come out mixed. The reader is downloaded when you start. Your pages are not sent anywhere.</Note>
      <ToolRow card tool={tool("organize")} why="first, if a page lies on its side" then="ocr" />
    </Layout>
  );
}
