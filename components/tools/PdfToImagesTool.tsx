"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfjs, tick } from "@/lib/pdf";

// DPI presets → pdf.js render scales, matching the reference (72dpi × scale).
const DPI = {
  "144": 2,
  "300": 4.17,
  "500": 6.94,
  "600": 8.33,
} as const;

export function PdfToImagesTool() {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<"png" | "jpeg">("png");
  const [dpi, setDpi] = useState<keyof typeof DPI>("144");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const pdfjs = await loadPdfjs();
      const { zipSync } = await import("fflate");
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const width = String(doc.numPages).length;
      const ext = format === "png" ? "png" : "jpg";
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const base = file.name.replace(/\.pdf$/i, "");
      const files: Record<string, Uint8Array> = {};
      for (let i = 1; i <= doc.numPages; i++) {
        setMsg(`rendering page ${i} / ${doc.numPages}…`);
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: DPI[dpi] });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        const blob = await new Promise<Blob>((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), mime, 0.92)
        );
        files[`page_${String(i).padStart(width, "0")}.${ext}`] = new Uint8Array(await blob.arrayBuffer());
        await tick(0);
      }

      if (doc.numPages === 1) {
        // a one-page PDF doesn't need a zip — hand back the image directly
        const only = Object.entries(files)[0];
        download(only[1], only[0], mime);
        setMsg(`1 image downloaded ✓`);
      } else {
        setMsg(`zipping ${doc.numPages} images…`);
        // store-only (level 0): PNG/JPEG are already compressed, so this is instant
        const zip = zipSync(files, { level: 0 });
        download(zip, `${base}_images.zip`, "application/zip");
        setMsg(`${doc.numPages} images zipped ✓`);
      }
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
        label="add a PDF to render"
        onFiles={(fs) => isPdf(fs[0]) && setFile(fs[0])}
      />
      {file && (
        <>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-muted-foreground">format:</span>
            {(["png", "jpeg"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFormat(f)}
                className={`px-4 py-1 border ${format === f ? "border-accent text-accent" : "border-border hover:border-accent"}`}
              >
                {f}
              </button>
            ))}
            <span className="text-muted-foreground ml-4">dpi:</span>
            {(Object.keys(DPI) as (keyof typeof DPI)[]).map((d) => (
              <button
                key={d}
                onClick={() => setDpi(d)}
                className={`px-3 py-1 border ${dpi === d ? "border-accent text-accent" : "border-border hover:border-accent"}`}
              >
                {d}
              </button>
            ))}
          </div>
          <button
            onClick={run}
            disabled={busy}
            className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
          >
            {busy ? "rendering…" : "render pages"}
          </button>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
