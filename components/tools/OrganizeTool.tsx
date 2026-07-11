"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfLib, loadPdfjs } from "@/lib/pdf";

interface PageState {
  srcIndex: number;
  thumb: string;
  rotation: number; // extra degrees on top of the page's own rotation
  deleted: boolean;
}

export function OrganizeTool() {
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PageState[]>([]);
  const [dragging, setDragging] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setMsg("rendering thumbnails…");
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      const next: PageState[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        // low-res thumbs (0.2 scale, matching the reference) keep memory sane
        const vp = page.getViewport({ scale: 0.35 });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        next.push({ srcIndex: i - 1, thumb: canvas.toDataURL(), rotation: 0, deleted: false });
      }
      setFile(f);
      setPages(next);
      setMsg(`${doc.numPages} pages`);
    } catch (e) {
      setMsg(`couldn't read this PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (target: number) => {
    if (dragging === null || dragging === target) return;
    setPages((ps) => {
      const next = [...ps];
      const [moved] = next.splice(dragging, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setDragging(null);
  };

  const save = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const { PDFDocument, degrees } = await loadPdfLib();
      const src = await PDFDocument.load(await file.arrayBuffer());
      const out = await PDFDocument.create();
      const kept = pages.filter((p) => !p.deleted);
      for (const p of kept) {
        const [page] = await out.copyPages(src, [p.srcIndex]);
        if (p.rotation !== 0) {
          page.setRotation(degrees((page.getRotation().angle + p.rotation) % 360));
        }
        out.addPage(page);
      }
      const bytes = await out.save();
      download(bytes, `${file.name.replace(/\.pdf$/i, "")}_organized.pdf`, "application/pdf");
      setMsg(`saved ${kept.length} pages ✓`);
    } catch (e) {
      setMsg(`save failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {!file && (
        <Dropzone accept="application/pdf" label="add a PDF to organize" onFiles={(fs) => load(fs[0])} />
      )}
      {pages.length > 0 && (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
            {pages.map((p, i) => (
              <div
                key={p.srcIndex}
                draggable={!p.deleted}
                onDragStart={() => setDragging(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => onDrop(i)}
                className={`border p-2 bg-card text-center ${
                  p.deleted
                    ? "border-border opacity-40"
                    : dragging === i
                      ? "border-accent"
                      : "border-border hover:border-accent cursor-move"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.thumb}
                  alt={`page ${i + 1}`}
                  className="w-full mb-2"
                  style={{ transform: `rotate(${p.rotation}deg)` }}
                />
                <div className="text-[10px] text-muted-foreground mb-1">
                  {i + 1}
                  {p.rotation ? ` · ${p.rotation}°` : ""}
                </div>
                <div className="flex justify-center gap-2 text-xs">
                  <button
                    onClick={() =>
                      setPages((ps) =>
                        ps.map((q, j) => (j === i ? { ...q, rotation: (q.rotation + 90) % 360 } : q))
                      )
                    }
                    className="hover:text-accent"
                    title="rotate 90°"
                  >
                    ↻
                  </button>
                  <button
                    onClick={() =>
                      setPages((ps) => ps.map((q, j) => (j === i ? { ...q, deleted: !q.deleted } : q)))
                    }
                    className={p.deleted ? "text-accent" : "hover:text-destructive"}
                    title={p.deleted ? "restore" : "delete"}
                  >
                    {p.deleted ? "undo" : "×"}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-3">
            <button
              onClick={save}
              disabled={busy || pages.every((p) => p.deleted)}
              className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
            >
              {busy ? "saving…" : "save pdf"}
            </button>
            <button
              onClick={() => {
                setFile(null);
                setPages([]);
                setMsg("");
              }}
              className="border border-border px-6 py-2 text-sm hover:border-accent"
            >
              start over
            </button>
          </div>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
