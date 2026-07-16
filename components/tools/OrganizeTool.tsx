"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfLib, loadPdfjs } from "@/lib/pdf";
import { useSrcParam } from "@/lib/src-param";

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
  const [preview, setPreview] = useState<number | null>(null);
  const [previewSrc, setPreviewSrc] = useState("");
  const docRef = useRef<PDFDocumentProxy | null>(null);

  const load = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setMsg("rendering thumbnails…");
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      docRef.current = doc; // reused for hi-res fullscreen previews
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

  useSrcParam(load);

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

  // render the previewed page at high resolution on demand
  useEffect(() => {
    if (preview === null) {
      setPreviewSrc("");
      return;
    }
    let cancelled = false;
    const page = pages[preview];
    const doc = docRef.current;
    if (!page || !doc) return;
    (async () => {
      try {
        const pg = await doc.getPage(page.srcIndex + 1);
        const base = pg.getViewport({ scale: 1 });
        const fit = Math.min(
          (window.innerWidth * 0.9) / base.width,
          (window.innerHeight * 0.9) / base.height
        );
        const vp = pg.getViewport({ scale: Math.max(1, Math.min(fit, 3)) * (window.devicePixelRatio || 1) });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await pg.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        } as Parameters<typeof pg.render>[0]).promise;
        if (!cancelled) setPreviewSrc(canvas.toDataURL());
      } catch {
        if (!cancelled) setPreviewSrc("");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preview, pages]);

  const rotatePage = (i: number) =>
    setPages((ps) => ps.map((q, j) => (j === i ? { ...q, rotation: (q.rotation + 90) % 360 } : q)));
  const toggleDelete = (i: number) =>
    setPages((ps) => ps.map((q, j) => (j === i ? { ...q, deleted: !q.deleted } : q)));

  // keyboard: Esc closes, ← / → step through pages, r rotates, d/x toggles delete
  useEffect(() => {
    if (preview === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreview(null);
      else if (e.key === "ArrowRight") setPreview((p) => (p === null ? p : Math.min(pages.length - 1, p + 1)));
      else if (e.key === "ArrowLeft") setPreview((p) => (p === null ? p : Math.max(0, p - 1)));
      else if (e.key === "r" && !e.repeat) rotatePage(preview);
      else if ((e.key === "d" || e.key === "x") && !e.repeat) toggleDelete(preview);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, pages.length]);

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
                <div className="group relative mb-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.thumb}
                    alt={`page ${i + 1}`}
                    className="w-full cursor-zoom-in"
                    style={{ transform: `rotate(${p.rotation}deg)` }}
                    onClick={() => setPreview(i)}
                    title="click to view fullscreen"
                  />
                  {!p.deleted && (
                    <span className="pointer-events-none absolute top-1 right-1 bg-background/80 text-accent px-1 text-[10px] opacity-0 group-hover:opacity-100 transition-opacity">
                      ⤢
                    </span>
                  )}
                </div>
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

      {preview !== null && pages[preview] && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95 p-6"
          onClick={() => setPreview(null)}
        >
          <div
            className="absolute top-4 right-4 flex items-center gap-4 text-sm text-muted-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              page {preview + 1} / {pages.length}
              {pages[preview].rotation ? ` · ${pages[preview].rotation}°` : ""}
            </span>
            <button onClick={() => rotatePage(preview)} className="hover:text-accent" title="rotate 90° (r)">
              ↻
            </button>
            <button
              onClick={() => toggleDelete(preview)}
              className={pages[preview].deleted ? "text-accent" : "hover:text-destructive"}
              title={pages[preview].deleted ? "restore (d)" : "delete (d)"}
            >
              {pages[preview].deleted ? "undo" : "×"}
            </button>
            <button onClick={() => setPreview(null)} className="hover:text-accent" title="close (Esc)">
              ✕
            </button>
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setPreview((p) => (p === null ? p : Math.max(0, p - 1)));
            }}
            disabled={preview === 0}
            className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-muted-foreground hover:text-accent disabled:opacity-20"
            title="previous (←)"
          >
            ‹
          </button>

          <div
            className="relative max-h-full max-w-full overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {previewSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewSrc}
                alt={`page ${preview + 1} fullscreen`}
                className={`max-h-[88vh] w-auto border border-border bg-white ${pages[preview].deleted ? "opacity-30" : ""}`}
                style={{ transform: `rotate(${pages[preview].rotation}deg)` }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">rendering page…</p>
            )}
            {pages[preview].deleted && (
              <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 border border-destructive text-destructive px-3 py-1 text-xs bg-background/90">
                deleted — press d to restore
              </span>
            )}
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setPreview((p) => (p === null ? p : Math.min(pages.length - 1, p + 1)));
            }}
            disabled={preview === pages.length - 1}
            className="absolute right-4 top-1/2 -translate-y-1/2 text-2xl text-muted-foreground hover:text-accent disabled:opacity-20"
            title="next (→)"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
