"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, loadPdfLib } from "@/lib/pdf";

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

  const run = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);

      const [W, H] = [841.89, 595.28]; // A4 landscape
      const margin = 36;
      const size = 9;
      const rowH = 18;
      const cols = Math.max(...rows.map((r) => r.length));
      const colW = (W - margin * 2) / cols;
      const ink = rgb(0.12, 0.12, 0.12);
      const line = rgb(0.8, 0.8, 0.8);

      let page = doc.addPage([W, H]);
      let y = H - margin;

      const clip = (t: string, f: typeof font) => {
        const max = colW - 8;
        if (f.widthOfTextAtSize(t, size) <= max) return t;
        let s = t;
        while (s.length > 1 && f.widthOfTextAtSize(s + "…", size) > max) s = s.slice(0, -1);
        return s + "…";
      };

      const drawRow = (cells: string[], header: boolean) => {
        const f = header ? bold : font;
        for (let c = 0; c < cols; c++) {
          const x = margin + c * colW;
          page.drawText(clip(cells[c] ?? "", f), { x: x + 4, y: y - size - 4, size, font: f, color: ink });
        }
        page.drawLine({ start: { x: margin, y: y - rowH }, end: { x: W - margin, y: y - rowH }, thickness: 0.5, color: line });
        y -= rowH;
      };

      const header = rows[0];
      drawRow(header, true);
      for (let i = 1; i < rows.length; i++) {
        if (y - rowH < margin) {
          page = doc.addPage([W, H]);
          y = H - margin;
          drawRow(header, true); // repeat header on each page
        }
        drawRow(rows[i], false);
      }

      const bytes = await doc.save();
      download(bytes, `${name}.pdf`, "application/pdf");
      setMsg(`${rows.length} rows → ${doc.getPageCount()}-page PDF ✓`);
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
