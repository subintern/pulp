"use client";

import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dropzone } from "@/components/Dropzone";
import { SendTo } from "@/components/SendTo";
import { Toast, type ToastState } from "@/components/Toast";
import { docThumbs, download, formatSize, isPdf, loadPdfLib, loadPdfjs } from "@/lib/pdf";
import { useSrcParam } from "@/lib/src-param";
import { useTouchReorder } from "@/lib/use-touch-reorder";

interface SrcFile {
  file: File;
  pageCount: number;
  thumbs: string[];
  doc: PDFDocumentProxy; // kept open for hi-res lightbox renders
}

interface PageCard {
  fileIdx: number;
  pageIdx: number; // 0-based page within its source file
  rotation: number;
  deleted: boolean;
}

// per-source tint palette — cycles past 6 files
const FILE_COLORS = [
  "hsl(var(--accent))",
  "hsl(150 60% 45%)",
  "hsl(35 90% 55%)",
  "hsl(280 60% 60%)",
  "hsl(200 80% 55%)",
  "hsl(0 70% 55%)",
];

const fileTag = (i: number) => String.fromCharCode(65 + (i % 26));

export function MergeTool() {
  const [files, setFiles] = useState<SrcFile[]>([]);
  const [cards, setCards] = useState<PageCard[]>([]);
  const [view, setView] = useState<"files" | "pages">("files");
  const [dragging, setDragging] = useState<number | null>(null);
  const [fileDragging, setFileDragging] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<number | null>(null);
  const [previewSrc, setPreviewSrc] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // any file add/remove/reorder rebuilds the page layout from scratch,
  // so per-page edits only survive while the file list is stable
  const rebuild = (fs: SrcFile[]) => {
    setFiles(fs);
    setCards(
      fs.flatMap((f, fileIdx) =>
        f.thumbs.map((_, pageIdx) => ({ fileIdx, pageIdx, rotation: 0, deleted: false }))
      )
    );
    setSelected(new Set());
    setPreview(null);
  };

  const addFiles = async (dropped: File[]) => {
    const pdfs = dropped.filter(isPdf);
    if (pdfs.length === 0) return;
    setBusy(true);
    setMsg("rendering thumbnails…");
    try {
      const pdfjs = await loadPdfjs();
      const added: SrcFile[] = [];
      for (const f of pdfs) {
        const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
        const thumbs = await docThumbs(doc);
        added.push({ file: f, pageCount: thumbs.length, thumbs, doc });
      }
      const next = [...files, ...added];
      rebuild(next);
      setResult(null);
      setMsg(`${next.length} file${next.length !== 1 ? "s" : ""} · ${next.reduce((n, f) => n + f.pageCount, 0)} pages`);
    } catch (e) {
      setMsg(`couldn't read a PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  useSrcParam((f) => addFiles([f]));

  const moveFile = (from: number, to: number) => {
    if (from === to || to < 0 || to >= files.length) return;
    const next = [...files];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    rebuild(next);
  };

  const removeFile = (i: number) => {
    const beforeFiles = files;
    const beforeCards = cards;
    rebuild(files.filter((_, j) => j !== i));
    setToast({
      msg: `removed ${beforeFiles[i].file.name}`,
      actionLabel: "undo",
      onAction: () => {
        setFiles(beforeFiles);
        setCards(beforeCards);
      },
    });
  };

  const onDropFile = (target: number) => {
    if (fileDragging === null || fileDragging === target) return;
    moveFile(fileDragging, target);
    setFileDragging(null);
  };

  const moveCard = (from: number, to: number) => {
    if (from === to) return;
    setCards((cs) => {
      const next = [...cs];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setSelected(new Set());
  };

  const onDropCard = (target: number) => {
    if (dragging === null || dragging === target) return;
    // dragging a selected card moves the whole selection as a block
    if (selected.has(dragging) && selected.size > 1) {
      setCards((cs) => {
        const block = cs.filter((_, i) => selected.has(i));
        const rest = cs.filter((_, i) => !selected.has(i));
        const before = cs.filter((_, i) => !selected.has(i) && i < target).length;
        rest.splice(before, 0, ...block);
        return rest;
      });
      setSelected(new Set());
    } else {
      moveCard(dragging, target);
    }
    setDragging(null);
  };

  const fileTouch = useTouchReorder(moveFile);
  const cardTouch = useTouchReorder(moveCard);

  const toggleSelect = (i: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const rotateCard = (i: number) =>
    setCards((cs) => cs.map((q, j) => (j === i ? { ...q, rotation: (q.rotation + 90) % 360 } : q)));

  const rotateSelected = () =>
    setCards((cs) =>
      cs.map((q, j) => (selected.has(j) ? { ...q, rotation: (q.rotation + 90) % 360 } : q))
    );

  const deleteWithUndo = (indices: number[]) => {
    const before = cards;
    setCards((cs) => cs.map((q, j) => (indices.includes(j) ? { ...q, deleted: true } : q)));
    setToast({
      msg: `${indices.length} page${indices.length !== 1 ? "s" : ""} deleted`,
      actionLabel: "undo",
      onAction: () => setCards(before),
    });
  };

  const toggleDelete = (i: number) => {
    if (cards[i].deleted) {
      setCards((cs) => cs.map((q, j) => (j === i ? { ...q, deleted: false } : q)));
    } else {
      deleteWithUndo([i]);
    }
  };

  const kept = cards.filter((c) => !c.deleted);

  const merge = async () => {
    setBusy(true);
    setMsg("");
    try {
      const { PDFDocument, degrees } = await loadPdfLib();
      // load each source once, then copy pages in card order
      const srcs = await Promise.all(
        files.map(async (f) =>
          PDFDocument.load(await f.file.arrayBuffer(), { ignoreEncryption: true })
        )
      );
      const out = await PDFDocument.create();
      for (const c of kept) {
        const [page] = await out.copyPages(srcs[c.fileIdx], [c.pageIdx]);
        if (c.rotation !== 0) {
          page.setRotation(degrees((page.getRotation().angle + c.rotation) % 360));
        }
        out.addPage(page);
      }
      const bytes = await out.save();
      download(bytes, "merged.pdf", "application/pdf");
      setResult({ bytes, name: "merged.pdf" });
      setMsg(`merged ${files.length} files → ${kept.length} pages, ${formatSize(bytes.length)} ✓`);
    } catch (e) {
      setMsg(`merge failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // hi-res lightbox render from the source file's open pdfjs doc
  useEffect(() => {
    if (preview === null) {
      setPreviewSrc("");
      return;
    }
    const card = cards[preview];
    const doc = card ? files[card.fileIdx]?.doc : null;
    if (!card || !doc) return;
    let cancelled = false;
    (async () => {
      try {
        const pg = await doc.getPage(card.pageIdx + 1);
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
  }, [preview, cards, files]);

  // keyboard: Esc closes, ← / → step, r rotates, d/x toggles delete
  useEffect(() => {
    if (preview === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreview(null);
      else if (e.key === "ArrowRight") setPreview((p) => (p === null ? p : Math.min(cards.length - 1, p + 1)));
      else if (e.key === "ArrowLeft") setPreview((p) => (p === null ? p : Math.max(0, p - 1)));
      else if (e.key === "r" && !e.repeat) rotateCard(preview);
      else if ((e.key === "d" || e.key === "x") && !e.repeat) toggleDelete(preview);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, cards]);

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        multiple
        label="add PDFs to merge"
        onFiles={addFiles}
      />

      {files.length > 0 && (
        <>
          <div className="flex gap-px bg-border border border-border text-xs">
            {(
              [
                ["files", "by file"],
                ["pages", "by page"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`flex-1 px-4 py-2 ${view === v ? "bg-primary text-primary-foreground" : "bg-card hover:bg-secondary"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {view === "files" && (
            <ul className="border border-border divide-y divide-border">
              {files.map((f, i) => (
                <li
                  key={f.file.name + i}
                  draggable
                  onDragStart={() => setFileDragging(i)}
                  onDragEnd={() => setFileDragging(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => onDropFile(i)}
                  {...fileTouch.bind(i)}
                  className={`flex items-center gap-3 px-4 py-2 text-xs ${
                    fileDragging === i || fileTouch.lifted === i ? "bg-secondary" : "bg-card"
                  }`}
                >
                  <span
                    className="cursor-grab select-none text-muted-foreground tracking-tighter"
                    title="drag to reorder"
                  >
                    ⋮⋮
                  </span>
                  <span
                    className="w-5 text-center font-bold"
                    style={{ color: FILE_COLORS[i % FILE_COLORS.length] }}
                  >
                    {fileTag(i)}
                  </span>
                  <span className="flex-1 truncate">{f.file.name}</span>
                  <span className="text-muted-foreground">
                    {f.pageCount} pg · {formatSize(f.file.size)}
                  </span>
                  <button onClick={() => moveFile(i, i - 1)} className="hover:text-accent px-1">↑</button>
                  <button onClick={() => moveFile(i, i + 1)} className="hover:text-accent px-1">↓</button>
                  <button onClick={() => removeFile(i)} className="hover:text-destructive px-1">×</button>
                </li>
              ))}
            </ul>
          )}

          {view === "pages" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                click pages to select · drag to reorder — even across files (long-press on touch) ·
                ⤢ for fullscreen. changing the file list resets page edits.
              </p>
              {selected.size > 0 && (
                <div className="flex items-center gap-4 border border-border bg-card px-4 py-2 text-xs">
                  <span className="text-accent">{selected.size} selected</span>
                  <button onClick={rotateSelected} className="hover:text-accent">
                    rotate ↻
                  </button>
                  <button
                    onClick={() => {
                      deleteWithUndo([...selected].filter((i) => !cards[i].deleted));
                      setSelected(new Set());
                    }}
                    className="hover:text-destructive"
                  >
                    delete ×
                  </button>
                  <button onClick={() => setSelected(new Set())} className="text-muted-foreground hover:text-accent">
                    clear
                  </button>
                </div>
              )}
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                {cards.map((c, i) => {
                  const color = FILE_COLORS[c.fileIdx % FILE_COLORS.length];
                  return (
                    <div
                      key={`${c.fileIdx}-${c.pageIdx}`}
                      draggable={!c.deleted}
                      onDragStart={() => setDragging(i)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => onDropCard(i)}
                      onClick={() => toggleSelect(i)}
                      {...cardTouch.bind(i)}
                      className={`border p-2 bg-card text-center cursor-pointer ${
                        c.deleted
                          ? "border-border opacity-40"
                          : selected.has(i)
                            ? "border-accent bg-secondary"
                            : dragging === i || cardTouch.lifted === i
                              ? "border-accent"
                              : "border-border hover:border-accent"
                      }`}
                      style={{ borderTopWidth: 3, borderTopColor: color }}
                    >
                      <div className="group relative mb-1">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={files[c.fileIdx].thumbs[c.pageIdx]}
                          alt={`${fileTag(c.fileIdx)} page ${c.pageIdx + 1}`}
                          className="w-full"
                          style={{ transform: `rotate(${c.rotation}deg)` }}
                        />
                        {selected.has(i) && (
                          <span className="pointer-events-none absolute top-1 left-1 bg-accent text-accent-foreground px-1 text-[10px]">
                            ✓
                          </span>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreview(i);
                          }}
                          className="absolute top-1 right-1 bg-background/80 text-accent px-1 text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                          title="view fullscreen"
                        >
                          ⤢
                        </button>
                      </div>
                      <div className="text-[10px] text-muted-foreground mb-1">
                        <span style={{ color }} className="font-bold">
                          {fileTag(c.fileIdx)}
                        </span>
                        ·{c.pageIdx + 1}
                        {c.rotation ? ` · ${c.rotation}°` : ""}
                      </div>
                      <div className="flex justify-center gap-2 text-xs">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            rotateCard(i);
                          }}
                          className="hover:text-accent"
                          title="rotate 90°"
                        >
                          ↻
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleDelete(i);
                          }}
                          className={c.deleted ? "text-accent" : "hover:text-destructive"}
                          title={c.deleted ? "restore" : "delete"}
                        >
                          {c.deleted ? "undo" : "×"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      <button
        onClick={merge}
        disabled={files.length < 1 || kept.length === 0 || busy}
        className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
      >
        {busy ? "working…" : `merge ${kept.length || ""} pages`}
      </button>
      {result && <SendTo bytes={result.bytes} name={result.name} exclude="merge" />}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      <Toast toast={toast} onClose={() => setToast(null)} />

      {preview !== null && cards[preview] && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95 p-6"
          onClick={() => setPreview(null)}
        >
          <div
            className="absolute top-4 right-4 flex items-center gap-4 text-sm text-muted-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              <span style={{ color: FILE_COLORS[cards[preview].fileIdx % FILE_COLORS.length] }} className="font-bold">
                {fileTag(cards[preview].fileIdx)}
              </span>
              ·{cards[preview].pageIdx + 1} — {preview + 1} / {cards.length}
              {cards[preview].rotation ? ` · ${cards[preview].rotation}°` : ""}
            </span>
            <button onClick={() => rotateCard(preview)} className="hover:text-accent" title="rotate 90° (r)">
              ↻
            </button>
            <button
              onClick={() => toggleDelete(preview)}
              className={cards[preview].deleted ? "text-accent" : "hover:text-destructive"}
              title={cards[preview].deleted ? "restore (d)" : "delete (d)"}
            >
              {cards[preview].deleted ? "undo" : "×"}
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
                className={`max-h-[88vh] w-auto border border-border bg-white ${cards[preview].deleted ? "opacity-30" : ""}`}
                style={{ transform: `rotate(${cards[preview].rotation}deg)` }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">rendering page…</p>
            )}
            {cards[preview].deleted && (
              <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 border border-destructive text-destructive px-3 py-1 text-xs bg-background/90">
                deleted — press d to restore
              </span>
            )}
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setPreview((p) => (p === null ? p : Math.min(cards.length - 1, p + 1)));
            }}
            disabled={preview === cards.length - 1}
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
