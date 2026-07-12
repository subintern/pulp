"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib } from "@/lib/pdf";

export function RepairTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    try {
      const { PDFDocument } = await loadPdfLib();
      // tolerant load, then a clean rewrite — fixes many broken xref / object streams
      const doc = await PDFDocument.load(await file.arrayBuffer(), {
        ignoreEncryption: true,
        throwOnInvalidObject: false,
        updateMetadata: false,
      });
      const count = doc.getPageCount();
      const bytes = await doc.save({ useObjectStreams: false });
      download(bytes, `repaired_${file.name}`, "application/pdf");
      setMsg(`rebuilt ${count} pages · ${formatSize(file.size)} → ${formatSize(bytes.byteLength)} ✓`);
    } catch (e) {
      setMsg(`couldn't repair this file: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label={file ? file.name : "drop a broken / won't-open PDF"}
        onFiles={(fs) => (isPdf(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a PDF"))}
      />
      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={!file || busy}
          className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40"
        >
          {busy ? "repairing…" : "repair"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        re-parses the file tolerantly and writes a clean copy — fixes broken cross-reference tables and
        malformed object streams. not a miracle worker, but it opens a lot of &ldquo;damaged&rdquo; PDFs.
      </p>
    </div>
  );
}
