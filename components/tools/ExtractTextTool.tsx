"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfjs } from "@/lib/pdf";

export function ExtractTextTool() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState("");

  const run = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setPreview("");
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      const parts: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        setMsg(`extracting page ${i} / ${doc.numPages}…`);
        const content = await (await doc.getPage(i)).getTextContent();
        const text = content.items
          .map((it) => ("str" in it ? it.str : ""))
          .join(" ");
        parts.push(`--- page ${i} ---\n${text}`);
      }
      const full = parts.join("\n\n");
      setPreview(full.slice(0, 4000));
      download(
        new Blob([full], { type: "text/plain" }),
        `${f.name.replace(/\.pdf$/i, "")}.txt`,
        "text/plain"
      );
      setMsg(`${doc.numPages} pages extracted ✓ (.txt downloaded)`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label="add a PDF to extract text from" onFiles={(fs) => run(fs[0])} />
      {busy && <p className="text-xs text-muted-foreground">{msg}</p>}
      {!busy && msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      {preview && (
        <pre className="border border-border bg-card p-4 text-xs whitespace-pre-wrap max-h-96 overflow-y-auto text-muted-foreground">
          {preview}
          {preview.length >= 4000 ? "\n…(truncated preview — full text in the download)" : ""}
        </pre>
      )}
    </div>
  );
}
