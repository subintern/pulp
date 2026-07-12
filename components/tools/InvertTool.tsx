"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib, loadPdfjs, tick } from "@/lib/pdf";

export function InvertTool() {
  const [file, setFile] = useState<File | null>(null);
  const [gray, setGray] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    try {
      const pdfjs = await loadPdfjs();
      const { PDFDocument } = await loadPdfLib();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const out = await PDFDocument.create();
      const scale = 2;
      for (let i = 1; i <= doc.numPages; i++) {
        setProgress(`page ${i} / ${doc.numPages}…`);
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale });
        const src = document.createElement("canvas");
        src.width = vp.width;
        src.height = vp.height;
        await page.render({
          canvasContext: src.getContext("2d")!,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        // re-draw through a CSS filter to invert (and optionally desaturate)
        const dst = document.createElement("canvas");
        dst.width = vp.width;
        dst.height = vp.height;
        const ctx = dst.getContext("2d")!;
        ctx.filter = `invert(1)${gray ? " grayscale(1)" : ""}`;
        ctx.drawImage(src, 0, 0);
        const jpg = dst.toDataURL("image/jpeg", 0.92);
        const embedded = await out.embedJpg(jpg);
        out.addPage([base.width, base.height]).drawImage(embedded, { x: 0, y: 0, width: base.width, height: base.height });
        await tick(0);
      }
      const bytes = await out.save();
      download(bytes, `inverted_${file.name}`, "application/pdf");
      setMsg(`inverted ${doc.numPages} pages · ${formatSize(bytes.byteLength)} ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label={file ? file.name : "drop a PDF to invert"}
        onFiles={(fs) => (isPdf(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a PDF"))}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={gray} onChange={(e) => setGray(e.target.checked)} />
        <span>also convert to grayscale</span>
      </label>
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!file || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "inverting…" : "invert colors"}
        </button>
        {progress && <span className="text-xs text-accent">{progress}</span>}
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        flips every color to its opposite — a light-on-dark version that&rsquo;s easier on the eyes at night.
        pages become flat images. runs entirely in your browser.
      </p>
    </div>
  );
}
