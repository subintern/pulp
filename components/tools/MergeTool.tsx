"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib, renderThumbs } from "@/lib/pdf";

interface SrcFile {
  file: File;
  pageCount: number;
  thumbs: string[];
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
  };

  const addFiles = async (dropped: File[]) => {
    const pdfs = dropped.filter(isPdf);
    if (pdfs.length === 0) return;
    setBusy(true);
    setMsg("rendering thumbnails…");
    try {
      const added: SrcFile[] = [];
      for (const f of pdfs) {
        const thumbs = await renderThumbs(await f.arrayBuffer());
        added.push({ file: f, pageCount: thumbs.length, thumbs });
      }
      const next = [...files, ...added];
      rebuild(next);
      setMsg(`${next.length} file${next.length !== 1 ? "s" : ""} · ${next.reduce((n, f) => n + f.pageCount, 0)} pages`);
    } catch (e) {
      setMsg(`couldn't read a PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const moveFile = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= files.length) return;
    const next = [...files];
    [next[i], next[j]] = [next[j], next[i]];
    rebuild(next);
  };

  const removeFile = (i: number) => {
    rebuild(files.filter((_, j) => j !== i));
  };

  const onDropFile = (target: number) => {
    if (fileDragging === null || fileDragging === target) return;
    const next = [...files];
    const [moved] = next.splice(fileDragging, 1);
    next.splice(target, 0, moved);
    rebuild(next);
    setFileDragging(null);
  };

  const onDropCard = (target: number) => {
    if (dragging === null || dragging === target) return;
    setCards((cs) => {
      const next = [...cs];
      const [moved] = next.splice(dragging, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setDragging(null);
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
      setMsg(`merged ${files.length} files → ${kept.length} pages, ${formatSize(bytes.length)} ✓`);
    } catch (e) {
      setMsg(`merge failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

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
                  className={`flex items-center gap-3 px-4 py-2 text-xs ${
                    fileDragging === i ? "bg-secondary" : "bg-card"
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
                  <button onClick={() => moveFile(i, -1)} className="hover:text-accent px-1">↑</button>
                  <button onClick={() => moveFile(i, 1)} className="hover:text-accent px-1">↓</button>
                  <button onClick={() => removeFile(i)} className="hover:text-destructive px-1">×</button>
                </li>
              ))}
            </ul>
          )}

          {view === "pages" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                drag pages to reorder — even across files. rotate or delete per page. changing the
                file list resets page edits.
              </p>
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
                      className={`border p-2 bg-card text-center ${
                        c.deleted
                          ? "border-border opacity-40"
                          : dragging === i
                            ? "border-accent"
                            : "border-border hover:border-accent cursor-move"
                      }`}
                      style={{ borderTopWidth: 3, borderTopColor: color }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={files[c.fileIdx].thumbs[c.pageIdx]}
                        alt={`${fileTag(c.fileIdx)} page ${c.pageIdx + 1}`}
                        className="w-full mb-1"
                        style={{ transform: `rotate(${c.rotation}deg)` }}
                      />
                      <div className="text-[10px] text-muted-foreground mb-1">
                        <span style={{ color }} className="font-bold">
                          {fileTag(c.fileIdx)}
                        </span>
                        ·{c.pageIdx + 1}
                        {c.rotation ? ` · ${c.rotation}°` : ""}
                      </div>
                      <div className="flex justify-center gap-2 text-xs">
                        <button
                          onClick={() =>
                            setCards((cs) =>
                              cs.map((q, j) =>
                                j === i ? { ...q, rotation: (q.rotation + 90) % 360 } : q
                              )
                            )
                          }
                          className="hover:text-accent"
                          title="rotate 90°"
                        >
                          ↻
                        </button>
                        <button
                          onClick={() =>
                            setCards((cs) =>
                              cs.map((q, j) => (j === i ? { ...q, deleted: !q.deleted } : q))
                            )
                          }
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
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
