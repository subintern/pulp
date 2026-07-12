"use client";

import { useState } from "react";
import { download, loadPdfLib } from "@/lib/pdf";

type Mode = "markdown" | "text";
type Word = { text: string; bold: boolean };

// split a line into words carrying a bold flag from **inline** markers
function tokenize(line: string): Word[] {
  const out: Word[] = [];
  let bold = false;
  for (const seg of line.split("**")) {
    for (const w of seg.split(/\s+/)) {
      if (w) out.push({ text: w, bold });
    }
    bold = !bold;
  }
  return out;
}

const SAMPLE = `# Meeting notes

**Date:** today

## Agenda
- Review the pulp roadmap
- Ship the new tools
- Plan the next batch

Regular paragraphs wrap automatically across the page, and **bold** runs inline. Write in Markdown or switch to plain text.`;

export function CreateTool() {
  const [mode, setMode] = useState<Mode>("markdown");
  const [src, setSrc] = useState(SAMPLE);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    setBusy(true);
    setMsg("");
    try {
      const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);

      const [W, H] = [595.28, 841.89];
      const margin = 56;
      const maxW = W - margin * 2;
      let page = doc.addPage([W, H]);
      let y = H - margin;
      const ink = rgb(0.1, 0.1, 0.1);

      const newPageIfNeeded = (lh: number) => {
        if (y - lh < margin) {
          page = doc.addPage([W, H]);
          y = H - margin;
        }
      };

      // lay out a list of (bold-flagged) words with wrapping at a given size/indent
      const writeWords = (words: Word[], size: number, indent = 0) => {
        const space = font.widthOfTextAtSize(" ", size);
        const lh = size * 1.45;
        let x = margin + indent;
        newPageIfNeeded(lh);
        if (words.length === 0) {
          y -= lh;
          return;
        }
        for (const word of words) {
          const f = word.bold ? bold : font;
          const w = f.widthOfTextAtSize(word.text, size);
          if (x + w > margin + maxW && x > margin + indent) {
            y -= lh;
            x = margin + indent;
            newPageIfNeeded(lh);
          }
          page.drawText(word.text, { x, y: y - size, size, font: f, color: ink });
          x += w + space;
        }
        y -= lh;
      };

      const lines = src.replace(/\r\n/g, "\n").split("\n");
      for (const raw of lines) {
        const line = raw.replace(/\s+$/, "");
        if (mode === "text") {
          writeWords(line.split(/\s+/).filter(Boolean).map((t) => ({ text: t, bold: false })), 11);
          continue;
        }
        if (!line.trim()) {
          y -= 8; // paragraph gap
          continue;
        }
        const h = /^(#{1,3})\s+(.*)$/.exec(line);
        if (h) {
          const size = h[1].length === 1 ? 22 : h[1].length === 2 ? 16 : 13;
          y -= 6;
          writeWords(tokenize(h[2]).map((w) => ({ ...w, bold: true })), size);
          continue;
        }
        const b = /^[-*]\s+(.*)$/.exec(line);
        if (b) {
          newPageIfNeeded(16);
          page.drawText("•", { x: margin, y: y - 11, size: 11, font, color: ink });
          writeWords(tokenize(b[1]), 11, 14);
          continue;
        }
        writeWords(tokenize(line), 11);
      }

      const bytes = await doc.save();
      download(bytes, "document.pdf", "application/pdf");
      setMsg(`created a ${doc.getPageCount()}-page PDF ✓`);
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 text-xs">
        <span className="text-muted-foreground">mode:</span>
        {(["markdown", "text"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`px-4 py-1 border ${mode === m ? "border-accent text-accent" : "border-border hover:border-accent"}`}
          >
            {m}
          </button>
        ))}
      </div>
      <textarea
        value={src}
        onChange={(e) => setSrc(e.target.value)}
        rows={14}
        spellCheck={false}
        className="w-full border border-border bg-card px-3 py-2 text-sm font-mono resize-y"
      />
      <div className="flex items-center gap-3">
        <button onClick={run} disabled={busy || !src.trim()} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
          {busy ? "building…" : "make PDF"}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === "markdown"
          ? "supports # / ## / ### headings, - bullets, and **bold**. built entirely in your browser."
          : "renders your text verbatim with word wrap. built entirely in your browser."}
      </p>
    </div>
  );
}
