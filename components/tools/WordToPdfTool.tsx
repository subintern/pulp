"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download } from "@/lib/pdf";
import { loadMammoth, elementToPdf } from "@/lib/office";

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
      const mammoth = await loadMammoth();
      setMsg("converting…");
      const { value: html } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
      // lay the HTML out at A4 width, offscreen, then rasterize to a PDF
      holder = document.createElement("div");
      holder.style.cssText =
        "position:fixed;left:-9999px;top:0;width:794px;padding:48px;background:#fff;color:#111;font-family:Georgia,serif;font-size:15px;line-height:1.5;";
      holder.innerHTML = html;
      document.body.appendChild(holder);
      const bytes = await elementToPdf(holder);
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
        renders the document&rsquo;s text, headings, lists, and tables to a PDF. the converter library loads
        once from a CDN; your file is read and converted on your device — nothing is uploaded.
      </p>
    </div>
  );
}
