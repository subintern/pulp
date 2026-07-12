"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, loadPdfLib, tick } from "@/lib/pdf";

// enhance presets ported from the reference DocScan (CSS canvas filters)
const PRESETS = {
  original: { label: "original", gray: false, brightness: 100, contrast: 100 },
  enhance: { label: "enhance", gray: false, brightness: 112, contrast: 148 },
  grayscale: { label: "grayscale", gray: true, brightness: 108, contrast: 158 },
  bw: { label: "black & white", gray: true, brightness: 130, contrast: 195 },
} as const;

type PresetKey = keyof typeof PRESETS;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      res(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      rej(new Error("couldn't load image"));
    };
    img.src = url;
  });
}

export function ScanTool() {
  const [files, setFiles] = useState<File[]>([]);
  const [preset, setPreset] = useState<PresetKey>("enhance");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!files.length) return;
    setBusy(true);
    setMsg("");
    try {
      const { PDFDocument } = await loadPdfLib();
      const out = await PDFDocument.create();
      const p = PRESETS[preset];
      const A4: [number, number] = [595.28, 841.89];
      for (let i = 0; i < files.length; i++) {
        setProgress(`page ${i + 1} / ${files.length}…`);
        const img = await loadImage(files[i]);
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d")!;
        ctx.filter = [p.gray ? "grayscale(1)" : "", `brightness(${p.brightness}%)`, `contrast(${p.contrast}%)`]
          .filter(Boolean)
          .join(" ");
        ctx.drawImage(img, 0, 0);
        const jpg = canvas.toDataURL("image/jpeg", 0.9);
        const embedded = await out.embedJpg(jpg);
        // fit the scan onto a centered A4 portrait page
        const scale = Math.min(A4[0] / embedded.width, A4[1] / embedded.height);
        const w = embedded.width * scale;
        const h = embedded.height * scale;
        const page = out.addPage(A4);
        page.drawImage(embedded, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2, width: w, height: h });
        await tick(0);
      }
      const bytes = await out.save();
      download(bytes, "scan.pdf", "application/pdf");
      setMsg(`${files.length}-page scan ✓`);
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
        accept="image/*"
        multiple
        label={files.length ? `${files.length} image${files.length === 1 ? "" : "s"} selected` : "drop photos of documents (add several for multiple pages)"}
        onFiles={(fs) => setFiles((prev) => [...prev, ...fs.filter((f) => f.type.startsWith("image/"))])}
      />
      <div className="flex items-center gap-2 text-xs flex-wrap">
        <span className="text-muted-foreground">enhance:</span>
        {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
          <button key={k} onClick={() => setPreset(k)} className={`px-3 py-1 border ${preset === k ? "border-accent text-accent" : "border-border hover:border-accent"}`}>
            {PRESETS[k].label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!files.length || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "scanning…" : "make scanned PDF"}
        </button>
        {files.length > 0 && (
          <button onClick={() => setFiles([])} className="border border-border px-4 py-2 text-sm hover:border-accent">clear</button>
        )}
        {progress && <span className="text-xs text-accent">{progress}</span>}
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        turns phone photos of documents into a clean, high-contrast scanned PDF — grayscale and
        brightness/contrast presets make paper look properly scanned. runs entirely in your browser.
      </p>
    </div>
  );
}
