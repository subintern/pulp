"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dropzone } from "@/components/Dropzone";
import { download, isPdf, loadPdfLib, loadPdfjs } from "@/lib/pdf";
import { useSrcParam } from "@/lib/src-param";

interface Item {
  id: string; // `${page}:${idx}`
  str: string;
  pdfX: number; // baseline origin, PDF points (y-up)
  pdfY: number;
  sizePts: number;
  widthPts: number;
  // display box (px, y-down) for the overlay input
  left: number;
  top: number;
  width: number;
  height: number;
}

const DISPLAY_SCALE = 1.5;

export function EditTextTool() {
  const [file, setFile] = useState<File | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(0);
  const [pageUrl, setPageUrl] = useState("");
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [items, setItems] = useState<Item[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const docRef = useRef<PDFDocumentProxy | null>(null);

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
      setPage(0);
      setEdits({});
      setMsg("");
    } catch (e) {
      setMsg(`couldn't read this PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  useSrcParam(load);

  // render current page + extract editable text runs with positions
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !file) return;
    let cancelled = false;
    (async () => {
      const pdfjs = await loadPdfjs();
      const pg = await doc.getPage(page + 1);
      const vp = pg.getViewport({ scale: DISPLAY_SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      await pg.render({ canvasContext: canvas.getContext("2d")!, viewport: vp } as Parameters<typeof pg.render>[0]).promise;
      const content = await pg.getTextContent();
      const next: Item[] = [];
      content.items.forEach((raw, idx) => {
        if (!("str" in raw) || !raw.str.trim()) return;
        const tr = raw.transform as number[];
        const sizePts = Math.hypot(tr[0], tr[1]);
        const disp = pdfjs.Util.transform(vp.transform, tr); // device coords, y-down
        const heightPx = Math.hypot(disp[2], disp[3]);
        next.push({
          id: `${page}:${idx}`,
          str: raw.str,
          pdfX: tr[4],
          pdfY: tr[5],
          sizePts,
          widthPts: raw.width as number,
          left: disp[4],
          top: disp[5] - heightPx,
          width: (raw.width as number) * DISPLAY_SCALE,
          height: heightPx,
        });
      });
      if (!cancelled) {
        setPageUrl(canvas.toDataURL());
        setDims({ w: vp.width, h: vp.height });
        setItems(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, page]);

  // ← / → step through pages (ignore while editing a text run)
  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowRight") setPage((p) => Math.min(numPages - 1, p + 1));
      else if (e.key === "ArrowLeft") setPage((p) => Math.max(0, p - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, numPages]);

  const editedCount = Object.keys(edits).length;

  const save = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("applying edits…");
    try {
      const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const helv = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();
      // re-extract every page's items so edits on non-current pages also apply
      const pdfjs = await loadPdfjs();
      const src = docRef.current!;
      for (let p = 0; p < numPages; p++) {
        const pageEdits = Object.keys(edits).filter((k) => k.startsWith(`${p}:`));
        if (!pageEdits.length) continue;
        const pg = await src.getPage(p + 1);
        const content = await pg.getTextContent();
        const target = pages[p];
        for (const key of pageEdits) {
          const idx = parseInt(key.split(":")[1], 10);
          const raw = content.items[idx];
          if (!raw || !("str" in raw)) continue;
          const tr = raw.transform as number[];
          const x = tr[4];
          const y = tr[5];
          const size = Math.hypot(tr[0], tr[1]);
          const newText = edits[key];
          const origW = raw.width as number;
          const newW = helv.widthOfTextAtSize(newText, size);
          // cover the original glyphs with a white box, then draw the new text
          target.drawRectangle({
            x: x - 1,
            y: y - size * 0.25,
            width: Math.max(origW, newW) + 2,
            height: size * 1.3,
            color: rgb(1, 1, 1),
          });
          if (newText) {
            target.drawText(newText, { x, y, size, font: helv, color: rgb(0, 0, 0) });
          }
        }
      }
      const bytes = await doc.save();
      download(bytes, `edited_${file.name}`, "application/pdf");
      setMsg(`applied ${editedCount} edit${editedCount === 1 ? "" : "s"} ✓`);
    } catch (e) {
      setMsg(`edit failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!file) {
    return (
      <div className="space-y-6">
        <Dropzone accept="application/pdf" label="drop a PDF to edit its text" onFiles={(fs) => load(fs[0])} />
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 text-xs">
        <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="border border-border px-2 py-1 hover:border-accent disabled:opacity-30">‹</button>
        <span className="text-muted-foreground">page {page + 1} / {numPages}</span>
        <button onClick={() => setPage((p) => Math.min(numPages - 1, p + 1))} disabled={page === numPages - 1} className="border border-border px-2 py-1 hover:border-accent disabled:opacity-30">›</button>
        <span className="ml-auto text-muted-foreground">click any text to edit · {editedCount} edited</span>
      </div>

      <div className="relative border border-border bg-white" style={{ width: dims.w, maxWidth: "100%" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {pageUrl && <img src={pageUrl} alt={`page ${page + 1}`} className="block w-full" draggable={false} />}
        {items.map((it) => {
          const val = edits[it.id] ?? it.str;
          const changed = it.id in edits && edits[it.id] !== it.str;
          return (
            <input
              key={it.id}
              value={val}
              onChange={(e) =>
                setEdits((prev) => {
                  const next = { ...prev };
                  if (e.target.value === it.str) delete next[it.id];
                  else next[it.id] = e.target.value;
                  return next;
                })
              }
              spellCheck={false}
              className={`absolute bg-transparent px-0 outline-none hover:bg-accent/10 focus:bg-accent/20 ${changed ? "ring-1 ring-accent" : ""}`}
              style={{
                left: `${(it.left / dims.w) * 100}%`,
                top: `${(it.top / dims.h) * 100}%`,
                width: `${(Math.max(it.width, 12) / dims.w) * 100}%`,
                height: `${(it.height / dims.h) * 100}%`,
                fontSize: `${it.height * 0.82}px`,
                lineHeight: `${it.height}px`,
                color: changed ? "#1d6deb" : "transparent",
                caretColor: "#1d6deb",
              }}
            />
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <button onClick={save} disabled={busy || editedCount === 0} className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40">
          {busy ? "saving…" : "apply & download"}
        </button>
        <button onClick={() => { setFile(null); setItems([]); setEdits({}); setPageUrl(""); setMsg(""); }} className="border border-border px-6 py-2 text-sm hover:border-accent">start over</button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        edits the existing text layer in place: changed runs are covered and redrawn in Helvetica, everything
        else stays untouched. works best on documents with a white background and standard fonts. runs entirely
        in your browser.
      </p>
    </div>
  );
}
