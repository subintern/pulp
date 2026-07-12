"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfjs, tick } from "@/lib/pdf";
import { loadXLSX } from "@/lib/office";

// group a page's text items into rows (by y) and cells (by x order)
async function pageRows(page: import("pdfjs-dist").PDFPageProxy): Promise<string[][]> {
  const content = await page.getTextContent();
  type Cell = { x: number; y: number; str: string; h: number };
  const cells: Cell[] = [];
  for (const it of content.items) {
    if (!("str" in it) || !it.str.trim()) continue;
    const tr = it.transform as number[];
    cells.push({ x: tr[4], y: tr[5], str: it.str.trim(), h: Math.hypot(tr[0], tr[1]) });
  }
  cells.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: string[][] = [];
  let curY: number | null = null;
  let row: Cell[] = [];
  const flush = () => {
    if (row.length) rows.push(row.sort((a, b) => a.x - b.x).map((c) => c.str));
    row = [];
  };
  for (const c of cells) {
    if (curY === null || Math.abs(c.y - curY) <= Math.max(3, c.h * 0.6)) {
      row.push(c);
      curY = curY === null ? c.y : (curY + c.y) / 2;
    } else {
      flush();
      row = [c];
      curY = c.y;
    }
  }
  flush();
  return rows;
}

export function PdfToExcelTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("loading converter…");
    try {
      const XLSX = await loadXLSX();
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const wb = XLSX.utils.book_new();
      for (let i = 1; i <= doc.numPages; i++) {
        setMsg(`extracting page ${i} / ${doc.numPages}…`);
        const rows = await pageRows(await doc.getPage(i));
        const ws = XLSX.utils.aoa_to_sheet(rows.length ? rows : [[""]]);
        XLSX.utils.book_append_sheet(wb, ws, `Page ${i}`.slice(0, 31));
        await tick(0);
      }
      const out = XLSX.write(wb, { type: "array", bookType: "xlsx" });
      download(new Uint8Array(out), file.name.replace(/\.pdf$/i, "") + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      setMsg(`${doc.numPages} sheet${doc.numPages === 1 ? "" : "s"} → .xlsx ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label={file ? file.name : "drop a PDF with tables"}
        onFiles={(fs) => (isPdf(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a PDF"))}
      />
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!file || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "converting…" : "convert to Excel"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        extracts the text layer into a spreadsheet, one sheet per page, grouping words into rows and columns
        by position. works best on PDFs that are already tabular. the parser loads once from a CDN; the file
        is read on your device — nothing is uploaded.
      </p>
    </div>
  );
}
