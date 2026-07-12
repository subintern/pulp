"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfLib, loadPdfjs, tick } from "@/lib/pdf";

// boxes are stored normalized (0..1) so they map cleanly at any render scale
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function RedactTool() {
  const [file, setFile] = useState<File | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [current, setCurrent] = useState(0); // 0-based
  const [boxes, setBoxes] = useState<Record<number, Box[]>>({});
  const [pageUrl, setPageUrl] = useState("");
  const [drag, setDrag] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);

  const load = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setMsg("loading…");
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      docRef.current = doc;
      setFile(f);
      setNumPages(doc.numPages);
      setCurrent(0);
      setBoxes({});
      setMsg("");
    } catch (e) {
      setMsg(`couldn't read this PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // render the current page for drawing on
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !file) return;
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(current + 1);
      const vp = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      await page.render({
        canvasContext: canvas.getContext("2d")!,
        viewport: vp,
      } as Parameters<typeof page.render>[0]).promise;
      if (!cancelled) setPageUrl(canvas.toDataURL());
    })();
    return () => {
      cancelled = true;
    };
  }, [file, current]);

  // ← / → step through pages (ignore while typing in a field)
  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowRight") setCurrent((c) => Math.min(numPages - 1, c + 1));
      else if (e.key === "ArrowLeft") setCurrent((c) => Math.max(0, c - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, numPages]);

  const rel = (e: React.MouseEvent) => {
    const r = surfaceRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const onDown = (e: React.MouseEvent) => {
    const p = rel(e);
    setDrag({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const onMove = (e: React.MouseEvent) => {
    if (!drag) return;
    const p = rel(e);
    setDrag({ x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) });
  };
  const onUp = () => {
    if (drag && drag.w > 0.005 && drag.h > 0.005) {
      setBoxes((b) => ({ ...b, [current]: [...(b[current] || []), drag] }));
    }
    setDrag(null);
  };

  const totalBoxes = Object.values(boxes).reduce((n, arr) => n + arr.length, 0);

  const save = async () => {
    if (!file || !docRef.current) return;
    setBusy(true);
    setMsg("applying redactions…");
    try {
      const { PDFDocument } = await loadPdfLib();
      const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const out = await PDFDocument.create();
      const doc = docRef.current;
      for (let i = 0; i < numPages; i++) {
        const pageBoxes = boxes[i] || [];
        if (pageBoxes.length === 0) {
          const [copied] = await out.copyPages(src, [i]); // untouched → keep vector/text
          out.addPage(copied);
          continue;
        }
        setMsg(`burning in page ${i + 1}…`);
        const page = await doc.getPage(i + 1);
        const base = page.getViewport({ scale: 1 });
        const R = 3;
        const vp = page.getViewport({ scale: R });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext("2d")!;
        await page.render({
          canvasContext: ctx,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        ctx.fillStyle = "black";
        for (const b of pageBoxes) {
          ctx.fillRect(b.x * vp.width, b.y * vp.height, b.w * vp.width, b.h * vp.height);
        }
        const jpg = canvas.toDataURL("image/jpeg", 0.95);
        const embedded = await out.embedJpg(jpg);
        out.addPage([base.width, base.height]).drawImage(embedded, {
          x: 0,
          y: 0,
          width: base.width,
          height: base.height,
        });
        await tick(0);
      }
      const bytes = await out.save();
      download(bytes, `redacted_${file.name}`, "application/pdf");
      setMsg(`redacted ${totalBoxes} area${totalBoxes === 1 ? "" : "s"} ✓`);
    } catch (e) {
      setMsg(`redaction failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!file) {
    return (
      <div className="space-y-6">
        <Dropzone accept="application/pdf" label="drop a PDF to redact" onFiles={(fs) => load(fs[0])} />
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      </div>
    );
  }

  const pageBoxes = boxes[current] || [];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 text-xs">
        <button onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0} className="border border-border px-2 py-1 hover:border-accent disabled:opacity-30">‹</button>
        <span className="text-muted-foreground">page {current + 1} / {numPages}</span>
        <button onClick={() => setCurrent((c) => Math.min(numPages - 1, c + 1))} disabled={current === numPages - 1} className="border border-border px-2 py-1 hover:border-accent disabled:opacity-30">›</button>
        {pageBoxes.length > 0 && (
          <button onClick={() => setBoxes((b) => ({ ...b, [current]: [] }))} className="ml-2 text-muted-foreground hover:text-destructive">clear this page</button>
        )}
        <span className="ml-auto text-muted-foreground">drag to cover · {totalBoxes} total</span>
      </div>

      <div
        ref={surfaceRef}
        className="relative w-full select-none border border-border bg-card cursor-crosshair"
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {pageUrl && <img src={pageUrl} alt={`page ${current + 1}`} className="w-full block pointer-events-none" draggable={false} />}
        {pageBoxes.map((b, i) => (
          <div
            key={i}
            className="absolute bg-black"
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
            onClick={(e) => {
              e.stopPropagation();
              setBoxes((bb) => ({ ...bb, [current]: pageBoxes.filter((_, j) => j !== i) }));
            }}
            title="click to remove"
          />
        ))}
        {drag && (
          <div className="absolute bg-black/60 border border-white/40" style={{ left: `${drag.x * 100}%`, top: `${drag.y * 100}%`, width: `${drag.w * 100}%`, height: `${drag.h * 100}%` }} />
        )}
      </div>

      <div className="flex items-center gap-3">
        <button onClick={save} disabled={busy || totalBoxes === 0} className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40">
          {busy ? "saving…" : "apply & download"}
        </button>
        <button onClick={() => { setFile(null); setPageUrl(""); setBoxes({}); setMsg(""); }} className="border border-border px-6 py-2 text-sm hover:border-accent">start over</button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        redacted pages are flattened to an image with the covered areas permanently removed — the text
        underneath is gone, not just hidden. pages you don&rsquo;t touch keep their original text.
      </p>
    </div>
  );
}
