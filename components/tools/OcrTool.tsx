"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfjs, tick } from "@/lib/pdf";
import { loadScript } from "@/lib/cdn";

// tesseract.js — lazy-loaded from CDN the first time OCR runs (pattern #2).
const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js";

interface Tesseract {
  recognize: (
    image: HTMLCanvasElement,
    lang: string,
    opts?: { logger?: (m: { status: string; progress: number }) => void }
  ) => Promise<{ data: { text: string } }>;
}

export function OcrTool() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState("");

  const loadFile = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setFile(f);
    setMsg("");
  };

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    setProgress("loading OCR engine…");
    try {
      const T = await loadScript<Tesseract>(TESSERACT_URL, "Tesseract");
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const out: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        setProgress(`page ${i} / ${doc.numPages} — recognizing…`);
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 2 }); // upscale for accuracy
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        const { data } = await T.recognize(canvas, "eng");
        out.push(`--- page ${i} ---\n${data.text.trim()}`);
        await tick();
      }
      const text = out.join("\n\n");
      download(new TextEncoder().encode(text), file.name.replace(/\.pdf$/i, "") + ".txt", "text/plain");
      setMsg(`OCR complete · ${doc.numPages} pages ✓`);
    } catch (e) {
      setMsg(`OCR failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label={file ? file.name : "drop a scanned PDF"} onFiles={loadFile} />
      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={!file || busy}
          className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40"
        >
          {busy ? "reading…" : "run OCR"}
        </button>
        {progress && <span className="text-xs text-accent">{progress}</span>}
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        for scanned PDFs with no text layer. the OCR engine loads once from a CDN; your file is
        never uploaded — recognition runs entirely on your device.
      </p>
    </div>
  );
}
