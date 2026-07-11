"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, loadPdfLib } from "@/lib/pdf";

const ACCEPT = "image/png,image/jpeg,image/jpg,image/webp,image/gif,image/bmp";

// pdf-lib only embeds JPG/PNG; normalize anything else through a canvas.
async function toPng(file: File): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const el = new Image();
      el.onload = () => res(el);
      el.onerror = rej;
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error("canvas encode failed"))), "image/png")
    );
    return await blob.arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ImagesToPdfTool() {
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

  const build = async () => {
    setBusy(true);
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.create();
      for (const f of files) {
        let image;
        if (f.type === "image/jpeg" || f.type === "image/jpg") {
          image = await doc.embedJpg(await f.arrayBuffer());
        } else if (f.type === "image/png") {
          image = await doc.embedPng(await f.arrayBuffer());
        } else {
          image = await doc.embedPng(await toPng(f));
        }
        const page = doc.addPage([image.width, image.height]);
        page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
      }
      const bytes = await doc.save();
      download(bytes, "images.pdf", "application/pdf");
      setMsg(`${files.length} images → ${formatSize(bytes.length)} ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept={ACCEPT} multiple label="add images" onFiles={(fs) => setFiles((p) => [...p, ...fs])} />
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
        onClick={build}
        disabled={!files.length || busy}
        className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
      >
        {busy ? "building…" : "build pdf"}
      </button>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
