"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfjs, tick } from "@/lib/pdf";
import { loadDocx } from "@/lib/office";

// group a page's text items into lines (by y), each line joined into a string
async function pageLines(page: import("pdfjs-dist").PDFPageProxy): Promise<string[]> {
  const content = await page.getTextContent();
  type T = { x: number; y: number; str: string; h: number };
  const items: T[] = [];
  for (const it of content.items) {
    if (!("str" in it)) continue;
    const tr = it.transform as number[];
    items.push({ x: tr[4], y: tr[5], str: it.str, h: Math.hypot(tr[0], tr[1]) });
  }
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: string[] = [];
  let curY: number | null = null;
  let line: T[] = [];
  const flush = () => {
    if (line.length) lines.push(line.sort((a, b) => a.x - b.x).map((t) => t.str).join("").replace(/\s+/g, " ").trim());
    line = [];
  };
  for (const t of items) {
    if (curY === null || Math.abs(t.y - curY) <= Math.max(3, t.h * 0.6)) {
      line.push(t);
      curY = curY === null ? t.y : (curY + t.y) / 2;
    } else {
      flush();
      line = [t];
      curY = t.y;
    }
  }
  flush();
  return lines;
}

export function PdfToWordTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("loading converter…");
    try {
      const docx = await loadDocx();
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const paras: unknown[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        setMsg(`extracting page ${i} / ${doc.numPages}…`);
        const lines = await pageLines(await doc.getPage(i));
        for (const l of lines) paras.push(new docx.Paragraph({ children: [new docx.TextRun(l)] }));
        if (i < doc.numPages) paras.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
        await tick(0);
      }
      const out = new docx.Document({ sections: [{ children: paras }] });
      const blob = await docx.Packer.toBlob(out);
      download(blob, file.name.replace(/\.pdf$/i, "") + ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      setMsg(`${doc.numPages} pages → .docx ✓`);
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
        label={file ? file.name : "drop a PDF"}
        onFiles={(fs) => (isPdf(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a PDF"))}
      />
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!file || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "converting…" : "convert to Word"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        extracts the text layer into an editable .docx, line by line, one page break per page. best for
        text-based PDFs (not scans). the converter loads once from a CDN; the file is read on your device —
        nothing is uploaded.
      </p>
    </div>
  );
}
