"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { isPdf, loadPdfjs, tick } from "@/lib/pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";

interface PageDiff {
  page: number;
  added: string[];
  removed: string[];
  same: boolean;
}

async function pageText(doc: PDFDocumentProxy, i: number): Promise<string> {
  const page = await doc.getPage(i);
  const content = await page.getTextContent();
  return content.items
    .map((it) => ("str" in it ? it.str : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// split into sentence-ish units and diff as sets (matches the reference's granularity)
function sentences(t: string): string[] {
  return t
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function CompareTool() {
  const [a, setA] = useState<File | null>(null);
  const [b, setB] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [diffs, setDiffs] = useState<PageDiff[] | null>(null);

  const run = async () => {
    if (!a || !b) return;
    setBusy(true);
    setMsg("");
    setDiffs(null);
    try {
      const pdfjs = await loadPdfjs();
      const [da, db] = await Promise.all([
        pdfjs.getDocument({ data: await a.arrayBuffer() }).promise,
        pdfjs.getDocument({ data: await b.arrayBuffer() }).promise,
      ]);
      const n = Math.max(da.numPages, db.numPages);
      const out: PageDiff[] = [];
      for (let i = 1; i <= n; i++) {
        setMsg(`comparing page ${i} / ${n}…`);
        const ta = i <= da.numPages ? sentences(await pageText(da, i)) : [];
        const tb = i <= db.numPages ? sentences(await pageText(db, i)) : [];
        const setA = new Set(ta);
        const setB = new Set(tb);
        const removed = ta.filter((s) => !setB.has(s));
        const added = tb.filter((s) => !setA.has(s));
        out.push({ page: i, added, removed, same: !added.length && !removed.length });
        await tick(0);
      }
      setDiffs(out);
      const changed = out.filter((d) => !d.same).length;
      setMsg(changed ? `${changed} of ${n} pages differ` : `identical text across ${n} pages ✓`);
    } catch (e) {
      setMsg(`compare failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Dropzone accept="application/pdf" label={a ? `A · ${a.name}` : "PDF A (original)"} onFiles={(fs) => isPdf(fs[0]) && setA(fs[0])} />
        <Dropzone accept="application/pdf" label={b ? `B · ${b.name}` : "PDF B (changed)"} onFiles={(fs) => isPdf(fs[0]) && setB(fs[0])} />
      </div>
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={!a || !b || busy} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "comparing…" : "compare text"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>

      {diffs && (
        <div className="space-y-3">
          {diffs.filter((d) => !d.same).map((d) => (
            <div key={d.page} className="border border-border bg-card p-3 text-xs space-y-1">
              <div className="text-muted-foreground mb-1">page {d.page}</div>
              {d.removed.map((s, i) => (
                <div key={`r${i}`} className="text-red-500">− {s}</div>
              ))}
              {d.added.map((s, i) => (
                <div key={`a${i}`} className="text-green-500">+ {s}</div>
              ))}
            </div>
          ))}
          {diffs.every((d) => d.same) && <p className="text-xs text-green-500">no text differences found.</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">compares the text layer sentence by sentence. both files stay on your device.</p>
    </div>
  );
}
