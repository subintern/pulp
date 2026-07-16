"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import {
  download,
  formatSize,
  isPdf,
  loadPdfLib,
  parseRanges,
  renderThumbs,
  tick,
} from "@/lib/pdf";
import { useSrcParam } from "@/lib/src-param";

type Mode = "visual" | "ranges" | "all" | "stitch";

// segment tint palette — cycles for docs with many cuts
const SEGMENT_COLORS = [
  "hsl(var(--accent))",
  "hsl(150 60% 45%)",
  "hsl(35 90% 55%)",
  "hsl(280 60% 60%)",
  "hsl(200 80% 55%)",
  "hsl(0 70% 55%)",
];

export function SplitTool() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [mode, setMode] = useState<Mode>("visual");
  const [expr, setExpr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [asZip, setAsZip] = useState(true);
  // cuts[i] = true means "cut after page i+1" (0-based gap index, gaps = pageCount-1)
  const [cuts, setCuts] = useState<Set<number>>(new Set());

  const load = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setMsg("loading…");
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: false });
      setFile(f);
      setPageCount(doc.getPageCount());
      setCuts(new Set());
      setMsg(`rendering ${doc.getPageCount()} pages…`);
      setThumbs(await renderThumbs(await f.arrayBuffer()));
      setMsg(`loaded — ${doc.getPageCount()} pages`);
    } catch {
      setMsg("couldn't read this PDF. is it password-protected?");
    } finally {
      setBusy(false);
    }
  };

  useSrcParam(load);

  // derive segments from cut points: [[startIdx, endIdx], …] 0-based inclusive
  const segments: [number, number][] = [];
  {
    let start = 0;
    for (let i = 0; i < pageCount; i++) {
      if (cuts.has(i) || i === pageCount - 1) {
        segments.push([start, i]);
        start = i + 1;
      }
    }
  }
  const segmentOf = (pageIdx: number) => segments.findIndex(([s, e]) => pageIdx >= s && pageIdx <= e);

  const { valid, errors } = parseRanges(expr, pageCount);
  const ready =
    file &&
    (mode === "all" ||
      (mode === "visual" && cuts.size > 0) ||
      (mode !== "visual" && valid.length > 0 && errors.length === 0));

  const run = async () => {
    if (!file || !ready) return;
    setBusy(true);
    try {
      const { PDFDocument } = await loadPdfLib();
      const src = await PDFDocument.load(await file.arrayBuffer());
      const total = src.getPageCount();
      const base = file.name.replace(/\.pdf$/i, "");

      // multi-file outputs go through here: either one .zip or N downloads
      const emit = async (parts: [string, Uint8Array][]) => {
        if (asZip && parts.length > 1) {
          const { zipSync } = await import("fflate");
          const entries: Record<string, Uint8Array> = {};
          for (const [name, bytes] of parts) entries[name] = bytes;
          const zipped = zipSync(entries, { level: 0 }); // PDFs don't recompress
          download(zipped, `${base}_split.zip`, "application/zip");
          setMsg(`${parts.length} files in one zip (${formatSize(zipped.length)}) ✓`);
        } else {
          for (const [name, bytes] of parts) {
            download(bytes, name, "application/pdf");
            await tick(parts.length > 20 ? 80 : 40);
          }
          setMsg(`${parts.length} file${parts.length !== 1 ? "s" : ""} downloaded ✓`);
        }
      };

      if (mode === "all") {
        // one file per page: page_01.pdf, page_02.pdf, …
        const width = String(total).length;
        const parts: [string, Uint8Array][] = [];
        for (let i = 0; i < total; i++) {
          const out = await PDFDocument.create();
          const [p] = await out.copyPages(src, [i]);
          out.addPage(p);
          parts.push([`page_${String(i + 1).padStart(width, "0")}.pdf`, await out.save()]);
          await tick(0);
        }
        await emit(parts);
      } else if (mode === "visual") {
        // one file per segment between cut points
        const parts: [string, Uint8Array][] = [];
        for (let s = 0; s < segments.length; s++) {
          const [start, end] = segments[s];
          const out = await PDFDocument.create();
          const idx = [];
          for (let i = start; i <= end; i++) idx.push(i);
          (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
          const label = start === end ? `p${start + 1}` : `p${start + 1}-${end + 1}`;
          parts.push([`${base}_part${s + 1}_${label}.pdf`, await out.save()]);
          await tick(0);
        }
        await emit(parts);
      } else if (mode === "stitch") {
        // merge the selected ranges into one new document
        const out = await PDFDocument.create();
        for (const [start, end] of valid) {
          const idx = [];
          for (let i = start - 1; i <= end - 1 && i < total; i++) idx.push(i);
          (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
        }
        const bytes = await out.save();
        download(bytes, `${base}_stitched.pdf`, "application/pdf");
        setMsg(`1 stitched PDF (${formatSize(bytes.length)}) ✓`);
      } else {
        // one file per range: pages_2-5.pdf / page_7.pdf
        const parts: [string, Uint8Array][] = [];
        for (const [start, end] of valid) {
          const out = await PDFDocument.create();
          const idx = [];
          for (let i = start - 1; i <= end - 1 && i < total; i++) idx.push(i);
          (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
          const name = start === end ? `page_${start}.pdf` : `pages_${start}-${end}.pdf`;
          parts.push([name, await out.save()]);
          await tick(0);
        }
        await emit(parts);
      }
    } catch (e) {
      setMsg(`split failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label="add a PDF to split" onFiles={(fs) => load(fs[0])} />
      {file && (
        <>
          <div className="flex gap-px bg-border border border-border text-xs">
            {(
              [
                ["visual", "visual"],
                ["ranges", "extract ranges"],
                ["all", "every page"],
                ["stitch", "stitch ranges"],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`flex-1 px-4 py-2 ${mode === m ? "bg-primary text-primary-foreground" : "bg-card hover:bg-secondary"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "visual" && (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                click the gap between two pages to cut there — each colored segment becomes its own PDF
              </p>
              {thumbs.length === 0 ? (
                <p className="text-xs text-muted-foreground">rendering thumbnails…</p>
              ) : (
                <div className="flex flex-wrap items-stretch gap-y-4">
                  {thumbs.map((t, i) => {
                    const seg = segmentOf(i);
                    const color = SEGMENT_COLORS[seg % SEGMENT_COLORS.length];
                    return (
                      <div key={i} className="flex items-stretch">
                        <div
                          className="border bg-card p-1.5 text-center w-24"
                          style={{ borderColor: cuts.size > 0 ? color : "hsl(var(--border))" }}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={t} alt={`page ${i + 1}`} className="w-full" />
                          <div className="text-[10px] text-muted-foreground mt-1">
                            {i + 1}
                            {cuts.size > 0 && (
                              <span style={{ color }}> · part {seg + 1}</span>
                            )}
                          </div>
                        </div>
                        {i < thumbs.length - 1 && (
                          <button
                            onClick={() =>
                              setCuts((c) => {
                                const next = new Set(c);
                                if (next.has(i)) next.delete(i);
                                else next.add(i);
                                return next;
                              })
                            }
                            className={`group w-6 flex flex-col items-center justify-center self-stretch ${
                              cuts.has(i) ? "" : "opacity-40 hover:opacity-100"
                            }`}
                            title={cuts.has(i) ? "remove cut" : "cut here"}
                          >
                            <span
                              className={`flex-1 border-l ${cuts.has(i) ? "border-accent" : "border-dashed border-border group-hover:border-accent"}`}
                            />
                            <span className={`text-xs ${cuts.has(i) ? "text-accent" : "text-muted-foreground"}`}>
                              ✂
                            </span>
                            <span
                              className={`flex-1 border-l ${cuts.has(i) ? "border-accent" : "border-dashed border-border group-hover:border-accent"}`}
                            />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {cuts.size > 0 && (
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>
                    {segments.length} parts:{" "}
                    {segments
                      .map(([s, e]) => (s === e ? `p${s + 1}` : `p${s + 1}–${e + 1}`))
                      .join(" · ")}
                  </span>
                  <button onClick={() => setCuts(new Set())} className="hover:text-accent underline">
                    clear cuts
                  </button>
                </div>
              )}
            </div>
          )}

          {(mode === "ranges" || mode === "stitch") && (
            <div>
              <input
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                placeholder={`e.g. 1-3, 7, 9-${pageCount}`}
                className="w-full bg-card border border-border px-4 py-2 text-sm placeholder:text-muted-foreground focus:border-accent outline-none"
              />
              {errors.length > 0 && (
                <p className="text-xs text-destructive mt-2">{errors.join(" · ")}</p>
              )}
            </div>
          )}
          {mode !== "stitch" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={asZip}
                onChange={(e) => setAsZip(e.target.checked)}
                className="accent-[hsl(var(--accent))]"
              />
              download as one .zip
            </label>
          )}
          <button
            onClick={run}
            disabled={!ready || busy}
            className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
          >
            {busy
              ? "splitting…"
              : mode === "visual" && cuts.size > 0
                ? `split into ${segments.length} files`
                : "split"}
          </button>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
