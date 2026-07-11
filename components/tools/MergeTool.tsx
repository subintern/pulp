"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib } from "@/lib/pdf";

export function MergeTool() {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const move = (i: number, dir: -1 | 1) => {
    setFiles((fs) => {
      const next = [...fs];
      const j = i + dir;
      if (j < 0 || j >= next.length) return fs;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const merge = async () => {
    setBusy(true);
    setMsg("");
    try {
      const { PDFDocument } = await loadPdfLib();
      const out = await PDFDocument.create();
      for (const f of files) {
        const src = await PDFDocument.load(await f.arrayBuffer(), {
          ignoreEncryption: true,
        });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p) => out.addPage(p));
      }
      const bytes = await out.save();
      download(bytes, "merged.pdf", "application/pdf");
      setMsg(`merged ${files.length} files → ${formatSize(bytes.length)} ✓`);
    } catch (e) {
      setMsg(`merge failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        multiple
        label="add PDFs to merge"
        onFiles={(fs) => setFiles((prev) => [...prev, ...fs.filter(isPdf)])}
      />
      {files.length > 0 && (
        <ul className="border border-border divide-y divide-border">
          {files.map((f, i) => (
            <li key={f.name + i} className="flex items-center gap-3 bg-card px-4 py-2 text-xs">
              <span className="text-muted-foreground w-6">{i + 1}.</span>
              <span className="flex-1 truncate">{f.name}</span>
              <span className="text-muted-foreground">{formatSize(f.size)}</span>
              <button onClick={() => move(i, -1)} className="hover:text-accent px-1">↑</button>
              <button onClick={() => move(i, 1)} className="hover:text-accent px-1">↓</button>
              <button
                onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}
                className="hover:text-destructive px-1"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        onClick={merge}
        disabled={files.length < 2 || busy}
        className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
      >
        {busy ? "merging…" : `merge ${files.length || ""} pdfs`}
      </button>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
