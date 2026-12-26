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
import { loadDocxPreview, loadXLSX, markPageNumbers, pagesToPdf } from "@/lib/office";

interface Sheet {
  rows: string[][];
  /** what the visitor has to know about the rows */
  notes: string[];
}

/** Without the rows and columns that hold nothing. */
function filled(rows: string[][]): string[][] {
  const used = new Set<number>();
  for (const r of rows) r?.forEach((c, j) => c.trim() && used.add(j));
  const cols = [...used].sort((a, b) => a - b);
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => cols.map((j) => r[j] ?? ""));
}

/** Quotes, escaped quotes and line breaks inside fields, as spreadsheets write them. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Excel writes semicolons where the comma is the decimal sign
  const first = /^.*[,;\t].*$/m.exec(s)?.[0].replace(/"[^"]*"/g, "") ?? "";
  const [mark] = ["\t", ";", ","].map((m) => [m, first.split(m).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a));
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && !field.trim()) quoted = true; // later in a field it is an inch mark
    else if (c === mark) {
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
  return filled(rows);
}

async function csvRows(file: File): Promise<Sheet> {
  const bytes = await file.arrayBuffer();
  const [a, b] = new Uint8Array(bytes);
  if (a === 0xff && b === 0xfe) return { rows: parseCsv(new TextDecoder("utf-16le").decode(bytes)), notes: [] };
  try {
    return { rows: parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), notes: [] };
  } catch {
    // what Excel on Windows saves as plain "CSV"
    return { rows: parseCsv(new TextDecoder("windows-1252").decode(bytes)), notes: ["This file does not say how its letters are stored. Check names with accents."] };
  }
}

/** The first sheet as Excel shows it, without what is hidden there. */
async function excelRows(file: File): Promise<Sheet> {
  const XLSX = await loadXLSX();
  const bytes = await file.arrayBuffer();
  const book = (() => {
    try {
      return XLSX.read(bytes, { type: "array", cellStyles: true, dateNF: "dd mmm yyyy" });
    } catch (e) {
      throw /password|encrypt/i.test((e as Error).message) ? new Say("This Excel file has a password. Save a copy without one and add that.") : e;
    }
  })();
  const names: string[] = book.SheetNames;
  const name = names.find((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden) ?? names[0];
  const sheet = book.Sheets[name];
  const rows: string[][] = [];
  let hidden = false;
  let unsolved = 0;
  for (const key of Object.keys(sheet)) {
    if (key.startsWith("!")) continue;
    const { r, c } = XLSX.utils.decode_cell(key);
    if (sheet["!rows"]?.[r]?.hidden || sheet["!cols"]?.[c]?.hidden) {
      hidden = true;
      continue;
    }
    const cell = sheet[key];
    const open = cell.f !== undefined && cell.v === undefined;
    if (open) unsolved++;
    (rows[r] ??= [])[c] = open ? "?" : String(XLSX.utils.format_cell(cell) ?? "").trim();
  }
  const notes = [];
  if (names.length > 1) notes.push(`Only the sheet “${name}” is printed.`);
  if (hidden) notes.push("Hidden rows and columns are left out.");
  if (unsolved) notes.push(`A ? stands in ${unsolved === 1 ? "one cell" : `${unsolved} cells`} where the file has a formula without its result. Open the file in Excel, save it and add it again.`);
  return { rows: filled(rows), notes };
}

export function CsvToPdfTool() {
  return <Workspace slug="csv-to-pdf">{({ file }) => <Table key={file.name + file.size} slug="csv-to-pdf" file={file} read={() => csvRows(file)} />}</Workspace>;
}

export function ExcelToPdfTool() {
  return <Workspace slug="excel-to-pdf">{({ file }) => <Table key={file.name + file.size} slug="excel-to-pdf" file={file} read={() => excelRows(file)} />}</Workspace>;
}

function Table({ slug, file, read }: { slug: "csv-to-pdf" | "excel-to-pdf"; file: File; read: () => Promise<Sheet> }) {
  const desk = useDesk();
  const job = useJob();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const rows = sheet?.rows;
  const { start } = job;

  useEffect(() => {
    void start(async (ctx) => {
      ctx.progress("Reading the table");
      const all = await read();
      ctx.signal.throwIfAborted();
      if (!all.rows.length) throw new Say(slug === "csv-to-pdf" ? "This CSV has no rows." : "The first sheet is empty.");
      if (all.rows.some((r) => r.some((c) => c.includes("₹")))) all.notes.push("₹ is printed as Rs, because the built-in font does not have it.");
      setSheet(all);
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
      {sheet && (
        <Note>
          {[`${sheet.rows.length} rows, ${sheet.rows[0].length} columns, on sideways A4 with the first row repeated on every page.`, ...sheet.notes].join(" ")}
        </Note>
      )}
    </Layout>
  );
}

async function wordToPdf(file: File, ctx: JobContext) {
  if (/\.doc$/i.test(file.name)) throw new Say("pulp reads .docx, not the older .doc. Open it in Word, save it as .docx and add that.");
  ctx.progress("Loading the Word reader");
  const preview = await loadDocxPreview();
  ctx.signal.throwIfAborted();
  ctx.progress("Laying out the pages");
  const data = await markPageNumbers(await file.arrayBuffer());
  ctx.signal.throwIfAborted();
  // laid out off screen with its headers, footers and fonts
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-9999px;top:0;background:#fff;";
  document.body.appendChild(holder);
  try {
    await preview.renderAsync(data, holder, undefined, {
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
      const { bytes, lost } = await wordToPdf(file, ctx);
      ctx.signal.throwIfAborted();
      desk.commit(new File([bytes as BlobPart], `${baseName(file.name)}.pdf`, { type: "application/pdf" }), {
        slug: "word-to-pdf",
        edit: "word-to-pdf",
        from: [file],
        title: "Your document is a PDF",
        note: lost && `Letters such as “${lost}” are only in the picture of the page. They can’t be copied, and search, “Black out parts” and “Find private details” do not see them.`,
      });
    });
  return (
    <Layout stage={<FileCard file={file} />} act={<Act job={job} label="Make the PDF" onRun={run} />}>
      <PanelHead slug="word-to-pdf" />
      <Note>Headers and footers stay, and the text can still be selected, except the numbers of lists and headings. A font this device does not have is replaced, so lines can break in other places.</Note>
    </Layout>
  );
}
