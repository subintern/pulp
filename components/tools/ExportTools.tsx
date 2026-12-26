"use client";

// PDF in, something else out: pictures, Word, Excel or plain text.

import { useDesk, useKept } from "@/components/Desk";
import { ToolRow } from "@/components/Finder";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note, Segment } from "@/components/ui";
import { baseName } from "@/lib/files";
import { engine, type JobContext } from "@/lib/engine";
import { encodeCanvas, openDoc, rasterPage } from "@/lib/doc";
import { loadDocx, loadXLSX } from "@/lib/office";
import { loadScript } from "@/lib/cdn";
import { tableOf, type Column } from "@/lib/spreadsheet";
import { lineText, pageLines, plainText } from "@/lib/text";
import { tool } from "@/lib/tools";

function NoText({ info }: { info: Ready["info"] }) {
  if (!info || info.hasText) return null;
  return (
    <div className="grid gap-3">
      <Note>The pages of this PDF are pictures, so there is no text to take out.</Note>
      <ToolRow card tool={tool("ocr")} />
    </div>
  );
}

// --- pictures ---

const DPI = { 144: 2, 300: 4.17, 500: 6.94, 600: 8.33 };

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
        ctx.signal.throwIfAborted();
        ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
        const canvas = await rasterPage(doc, n, { scale: DPI[dpi] });
        files.push({ name: `${baseName(file.name)}-page-${String(n).padStart(width, "0")}.${ext}`, bytes: await encodeCanvas(canvas, `image/${type}`, 0.92) });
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

async function toWord(file: File, ctx: JobContext): Promise<{ output: File; title: string }> {
  ctx.progress("Loading the Word writer");
  const docx = await loadDocx();
  const doc = await openDoc(file);
  const paras: unknown[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    for (const line of await pageLines(file, n)) paras.push(new docx.Paragraph({ children: [new docx.TextRun(lineText(line))] }));
    if (n < doc.numPages) paras.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
  }
  const blob: Blob = await docx.Packer.toBlob(new docx.Document({ sections: [{ children: paras }] }));
  return { output: new File([blob], `${baseName(file.name)}.docx`, { type: blob.type }), title: "Your Word file is ready" };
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

async function toExcel(file: File, ctx: JobContext): Promise<{ output: File; title: string; note?: string }> {
  ctx.progress("Loading the Excel writer");
  const XLSX = await loadXLSX();
  const doc = await openDoc(file);
  const book = XLSX.utils.book_new();
  let columns: Column[] = [];
  let digits = false;
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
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

async function toText(file: File, ctx: JobContext) {
  const doc = await openDoc(file);
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    ctx.signal.throwIfAborted();
    ctx.progress(`Page ${n} of ${doc.numPages}`, (n - 1) / doc.numPages);
    pages.push(await plainText(file, n));
  }
  const words = pages.join(" ").split(/\s+/).filter(Boolean).length;
  return { ...textFile(file, pages), title: `${words.toLocaleString("en")} words` };
}

function Export({ file, info, slug, label, note, make }: Ready & { slug: string; label: string; note?: string; make: (file: File, ctx: JobContext) => Promise<{ output: File; title: string; text?: string; note?: string }> }) {
  const desk = useDesk();
  const job = useJob();
  const empty = info !== null && !info.hasText;
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={label} disabled={empty} onRun={() => job.start(async (ctx) => {
      const result = await make(file, ctx);
      ctx.signal.throwIfAborted();
      desk.finish({ slug, ...result });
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
  const run = () =>
    job.start(async (ctx) => {
      ctx.progress("Loading the reader, first time only");
      const doc = await openDoc(file);
      let page = 0;
      const reader = await startReader(ctx.signal, (m) => {
        if (m.status === "recognizing text") ctx.progress(`Reading page ${page} of ${doc.numPages}`, (page - 1 + m.progress) / doc.numPages);
      });
      const stop = () => void reader.terminate();
      ctx.signal.addEventListener("abort", stop);
      try {
        const pages: string[] = [];
        for (page = 1; page <= doc.numPages; page++) {
          ctx.signal.throwIfAborted();
          ctx.progress(`Reading page ${page} of ${doc.numPages}`, (page - 1) / doc.numPages);
          // about 2000 px across reads best; huge photo pages must not grow further
          const { width } = (await doc.getPage(page)).getViewport({ scale: 1 });
          const canvas = await rasterPage(doc, page, { scale: Math.min(3, Math.max(0.5, 2000 / width)) });
          ctx.signal.throwIfAborted();
          const { data } = await Promise.race([reader.recognize(canvas), new Promise<never>((_, no) => ctx.signal.addEventListener("abort", () => no(ctx.signal.reason)))]);
          pages.push(data.text.trim());
        }
        ctx.signal.throwIfAborted();
        const words = pages.join(" ").split(/\s+/).filter(Boolean).length;
        desk.finish({ slug: "ocr", ...textFile(file, pages), title: words ? `${words.toLocaleString("en")} words found` : "No words found" });
      } finally {
        ctx.signal.removeEventListener("abort", stop);
        stop();
      }
    });
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Read the text" onRun={run} />}>
      <PanelHead slug="ocr" />
      {info?.hasText ? (
        <>
          <Note>This PDF already has text. Copying it out is quicker and has no reading mistakes.</Note>
          <ToolRow card tool={tool("extract-text")} />
        </>
      ) : (
        <Note>Reads printed English. The reader is downloaded once; your pages are not sent anywhere.</Note>
      )}
    </Layout>
  );
}
