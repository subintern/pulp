"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download } from "@/lib/pdf";
import { rowsToPdf } from "@/lib/table-pdf";
import { useSrcParam } from "@/lib/src-param";

// minimal RFC-4180-ish CSV parser (handles quotes, escaped quotes, newlines in fields)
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

export function CsvToPdfTool() {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [name, setName] = useState("table");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = async (f: File) => {
    try {
      const parsed = parseCsv(await f.text());
      if (!parsed.length) return setMsg("no rows found in that CSV");
      setRows(parsed);
      setName(f.name.replace(/\.csv$/i, ""));
      setMsg(`${parsed.length} rows × ${parsed[0].length} columns`);
    } catch (e) {
      setMsg(`couldn't read CSV: ${(e as Error).message}`);
    }
  };

  useSrcParam(load);

  const run = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const bytes = await rowsToPdf(rows);
      download(bytes, `${name}.pdf`, "application/pdf");
      setMsg(`${rows.length} rows → table PDF ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept=".csv,text/csv" label={rows ? `${name}.csv` : "drop a .csv file"} onFiles={(fs) => fs[0] && load(fs[0])} />
      {rows && (
        <button onClick={run} disabled={busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "building…" : "make table PDF"}
        </button>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      <p className="text-xs text-muted-foreground">
        turns a CSV into a landscape table PDF with a repeating header row. parsed and rendered entirely in
        your browser.
      </p>
    </div>
  );
}
