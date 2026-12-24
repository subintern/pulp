"use client";

// Word, Excel and CSV in, PDF out. The converters are loaded from a CDN the first
// time they run; the file itself is read here.

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Act, FileCard, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Note } from "@/components/ui";
import { baseName } from "@/lib/files";
import { engine, type JobContext } from "@/lib/engine";
import { Say } from "@/lib/say";
import { loadDocxPreview, loadXLSX, pagesToPdf } from "@/lib/office";

/** Quotes, escaped quotes and line breaks inside fields, as spreadsheets write them. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

async function excelRows(file: File): Promise<{ sheet: string; rows: string[][] }> {
  const XLSX = await loadXLSX();
  const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = book.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(book.Sheets[sheet], { header: 1, blankrows: false, defval: "" }) as unknown[][];
  return { sheet, rows: rows.map((r) => r.map((c) => (c == null ? "" : String(c)))) };
}

export function CsvToPdfTool() {
  return <Workspace slug="csv-to-pdf">{({ file }) => <Table key={file.name + file.size} slug="csv-to-pdf" file={file} read={async () => parseCsv(await file.text())} />}</Workspace>;
}

export function ExcelToPdfTool() {
  return <Workspace slug="excel-to-pdf">{({ file }) => <Table key={file.name + file.size} slug="excel-to-pdf" file={file} read={async () => (await excelRows(file)).rows} />}</Workspace>;
}

function Table({ slug, file, read }: { slug: "csv-to-pdf" | "excel-to-pdf"; file: File; read: () => Promise<string[][]> }) {
  const desk = useDesk();
  const job = useJob();
  const [rows, setRows] = useState<string[][] | null>(null);
  const { start } = job;

  useEffect(() => {
    void start(async (ctx) => {
      ctx.progress("Reading the table");
      const all = await read();
      ctx.signal.throwIfAborted();
      if (!all.length) throw new Say(slug === "csv-to-pdf" ? "This CSV has no rows." : "The first sheet is empty.");
      setRows(all);
    });
    // read once per file: the parent keys this component on it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = () =>
    job.start(async (ctx) => {
      const bytes = await engine("table", { rows: rows! }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], `${baseName(file.name)}.pdf`, { type: "application/pdf" }), { slug, edit: slug, from: [file], title: `${rows!.length} rows printed` });
    });

  return (
    <Layout
      mode="strip"
      stage={
        rows ? (
          <div className="max-h-[50dvh] overflow-auto p-4 lg:max-h-none lg:p-6">
            <table className="min-w-full overflow-hidden rounded-xl bg-white text-[13.5px] text-[#222] shadow-sm">
              <tbody>
                {rows.slice(0, 60).map((r, i) => (
                  <tr key={i} className="border-b border-black/10 last:border-0">
                    {r.map((c, j) => (
                      <td key={j} className={`max-w-[240px] truncate whitespace-nowrap px-3 py-2 ${i === 0 ? "font-bold" : ""}`}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <FileCard file={file} />
        )
      }
      act={<Act job={job} label="Make the PDF" disabled={!rows} onRun={run} />}
    >
      <PanelHead slug={slug} />
      {rows && (
        <Note>
          {rows.length} rows, {Math.max(...rows.map((r) => r.length))} columns, on sideways A4 with the first row repeated on every page.
          {slug === "excel-to-pdf" && " Only the first sheet is printed."}
        </Note>
      )}
    </Layout>
  );
}

async function wordToPdf(file: File, ctx: JobContext): Promise<Uint8Array> {
  if (/\.doc$/i.test(file.name)) throw new Say("pulp reads .docx, not the older .doc. Open it in Word, save it as .docx and add that.");
  ctx.progress("Loading the Word reader");
  const preview = await loadDocxPreview();
  ctx.signal.throwIfAborted();
  ctx.progress("Laying out the pages");
  // laid out off screen with its real pages, headers, footers and fonts
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-9999px;top:0;background:#fff;";
  document.body.appendChild(holder);
  try {
    await preview.renderAsync(await file.arrayBuffer(), holder, undefined, {
      inWrapper: false,
      renderAltChunks: false, // never put embedded HTML into a same-origin iframe
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      ignoreLastRenderedPageBreak: false,
    });
    await document.fonts.ready;
    const pages = [...holder.querySelectorAll<HTMLElement>("section.docx")];
    return await pagesToPdf(pages.length ? pages : [holder], (done, total) => {
      ctx.signal.throwIfAborted();
      ctx.progress(`Page ${done + 1} of ${total}`, done / total);
    });
  } finally {
    holder.remove();
  }
}

export function WordToPdfTool() {
  return <Workspace slug="word-to-pdf">{({ file }) => <Word file={file} />}</Workspace>;
}

function Word({ file }: { file: File }) {
  const desk = useDesk();
  const job = useJob();
  const run = () =>
    job.start(async (ctx) => {
      const bytes = await wordToPdf(file, ctx);
      ctx.signal.throwIfAborted();
      desk.commit(new File([bytes as BlobPart], `${baseName(file.name)}.pdf`, { type: "application/pdf" }), { slug: "word-to-pdf", edit: "word-to-pdf", from: [file], title: "Your document is a PDF" });
    });
  return (
    <Layout stage={<FileCard file={file} />} act={<Act job={job} label="Make the PDF" onRun={run} />}>
      <PanelHead slug="word-to-pdf" />
      <Note>Headers, footers and fonts stay, and the text can still be selected.</Note>
    </Layout>
  );
}
