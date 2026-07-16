"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download } from "@/lib/pdf";
import { loadDocxPreview, pagesToPdf } from "@/lib/office";

const isDocx = (f: File) => /\.docx?$/i.test(f.name);

export function WordToPdfTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("loading converter…");
    let holder: HTMLDivElement | null = null;
    try {
      const preview = await loadDocxPreview();
      setMsg("converting…");
      // docx-preview lays the document out with its real page geometry —
      // headers, footers, fonts, margins — one <section> per page. It sizes
      // pages itself; the holder just parks it offscreen.
      holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:-9999px;top:0;background:#fff;";
      document.body.appendChild(holder);
      await preview.renderAsync(await file.arrayBuffer(), holder, undefined, {
        inWrapper: false,
        breakPages: true,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        ignoreLastRenderedPageBreak: false,
      });
      // wait for any embedded/document fonts to be ready before rasterizing
      await document.fonts.ready;
      const pages = Array.from(holder.querySelectorAll<HTMLElement>("section.docx"));
      setMsg("rendering pages…");
      const bytes = await pagesToPdf(pages.length ? pages : [holder]);
      download(bytes, file.name.replace(/\.docx?$/i, "") + ".pdf", "application/pdf");
      setMsg("converted to PDF ✓");
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      if (holder) document.body.removeChild(holder);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept=".doc,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        label={file ? file.name : "drop a .docx file"}
        onFiles={(fs) => (isDocx(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a Word document"))}
      />
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!file || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "converting…" : "convert to PDF"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        renders the document with its real page layout — headers, footers, fonts, margins — and the
        PDF text stays selectable and searchable. the converter library loads once from a CDN; your
        file is read and converted on your device — nothing is uploaded.
      </p>
    </div>
  );
}
