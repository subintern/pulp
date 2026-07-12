"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download } from "@/lib/pdf";
import { loadXLSX } from "@/lib/office";
import { rowsToPdf } from "@/lib/table-pdf";

const isXls = (f: File) => /\.(xlsx?|xlsm)$/i.test(f.name);

export function ExcelToPdfTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("loading converter…");
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows: string[][] = XLSX.utils
        .sheet_to_json(sheet, { header: 1, blankrows: false, defval: "" })
        .map((r: unknown[]) => r.map((c) => (c == null ? "" : String(c))));
      if (!rows.length) {
        setMsg("the first sheet is empty");
        return;
      }
      const bytes = await rowsToPdf(rows);
      download(bytes, file.name.replace(/\.(xlsx?|xlsm)$/i, "") + ".pdf", "application/pdf");
      setMsg(`${rows.length} rows from “${wb.SheetNames[0]}” → table PDF ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept=".xls,.xlsx,.xlsm"
        label={file ? file.name : "drop an .xlsx file"}
        onFiles={(fs) => (isXls(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not an Excel file"))}
      />
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!file || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "converting…" : "convert to PDF"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        converts the first sheet into a clean landscape table PDF. the parser loads once from a CDN; your
        spreadsheet is read on your device — nothing is uploaded.
      </p>
    </div>
  );
}
