"use client";

// Reading on the page: find with marks where the words stand, text that can be
// selected and handed to a tool, and a dark view that never touches the file.

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useDesk, useInfo } from "./Desk";
import { Icon } from "./ui";
import type { Box, Hit } from "@/lib/text";
import { kindOf } from "@/lib/files";

export const boxStyle = (b: Box): CSSProperties => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });

/** Found words, marked on one page. */
export function Hits({ file, page }: { file: File; page: number }) {
  const { file: open, find } = useDesk();
  if (!find || open !== file) return null;
  return (
    <>
      {find.hits.map((h, i) =>
        h.page === page ? h.boxes.map((b, j) => <span key={`${i}-${j}`} className="hit" data-at={i === find.at || undefined} data-hit={j === 0 ? i : undefined} style={boxStyle(b)} />) : null
      )}
    </>
  );
}

/** Find and the dark view, floating over the document. */
export function StageTools() {
  const desk = useDesk();
  const { file, find, setFind, night, setNight } = desk;
  const info = useInfo(file && kindOf(file) === "pdf" ? file : null);
  const input = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const ready = !!info && info.pages > 0;

  const openFind = useCallback(() => {
    setFind((f) => f ?? { query: "", hits: [], at: 0 });
    requestAnimationFrame(() => input.current?.select());
  }, [setFind]);

  useEffect(() => {
    if (!ready) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "f" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (document.activeElement === input.current && input.current) return; // a second press opens the browser's own
      e.preventDefault();
      openFind();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [ready, openFind]);

  const query = find?.query ?? "";
  useEffect(() => {
    if (!file || !info || find === null) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      const { findAll, wordRule } = await import("@/lib/text");
      const rule = query.trim().length > 1 ? wordRule(query) : null;
      setSearching(!!rule);
      const hits = rule ? await findAll(file, info.pages, [rule], stop.signal).catch(() => null) : [];
      if (stop.signal.aborted) return;
      setSearching(false);
      setFailed(!hits);
      setFind((f) => f && { ...f, hits: hits ?? [], at: 0 });
    }, 160);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
    // the hits themselves must not start another search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, info, query, find === null]);

  const at = find?.at ?? 0;
  const count = find?.hits.length ?? 0;
  useEffect(() => {
    if (!count) return;
    // after the page tools had a chance to turn to the page
    const t = setTimeout(() => document.querySelector(`[data-hit="${at}"]`)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" }), 60);
    return () => clearTimeout(t);
  }, [at, count, query]);

  if (!ready) return null;
  const step = (d: number) => count && setFind((f) => f && { ...f, at: (f.at + d + count) % count });

  return (
    <div className="stage-tools" data-open={!!find || undefined}>
      {find ? (
        <div className="fade-in flex w-full items-center">
          <Icon name="search" size={17} className="ml-4 shrink-0 text-muted-foreground" />
          <input
            ref={input}
            autoFocus
            type="search"
            aria-label="Find in this PDF"
            placeholder="Find in this PDF"
            className="h-11 min-w-0 flex-1 bg-transparent px-3 text-[16px] outline-none [&::-webkit-search-cancel-button]:hidden"
            value={query}
            onChange={(e) => setFind({ query: e.target.value, hits: find.hits, at: 0 })}
            onKeyDown={(e) => {
              if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
              if (e.key === "Escape") setFind(null);
            }}
          />
          <span role="status" className="shrink-0 px-1 text-[13.5px] tabular-nums text-muted-foreground">
            {query.trim().length < 2 ? "" : searching ? "…" : count ? `${at + 1} of ${count}` : failed ? "Can’t search" : info.hasText ? "Not in text" : "No text"}
          </span>
          <button className="icon-btn" aria-label="Previous match" disabled={count < 2} onClick={() => step(-1)}>
            <Icon name="arrow-up" size={17} />
          </button>
          <button className="icon-btn" aria-label="Next match" disabled={count < 2} onClick={() => step(1)}>
            <Icon name="arrow-down" size={17} />
          </button>
          {count > 0 && (
            <button
              className="icon-btn"
              aria-label={`Black out all ${count}`}
              title="Black out all of them"
              onClick={() => {
                // searched again there: with exact boxes, and in what only the file holds
                desk.intent.current = { tool: "redact", find: find.query };
                setFind(null);
                void desk.go("redact");
              }}
            >
              <Icon name="eraser" size={18} />
            </button>
          )}
          <button className="icon-btn" aria-label="Close find" onClick={() => setFind(null)}>
            <Icon name="x" size={18} />
          </button>
        </div>
      ) : (
        <>
          <button className="stage-tool" aria-label="Find in this PDF" onClick={openFind}>
            <Icon name="search" size={18} />
            <span>Find</span>
          </button>
          <button className="stage-tool" aria-label={night ? "Light pages" : "Dark pages"} onClick={() => setNight(!night)}>
            <Icon name={night ? "sun" : "moon"} size={18} />
            <span>{night ? "Light pages" : "Dark pages"}</span>
          </button>
        </>
      )}
    </div>
  );
}

/** Real, selectable text laid over the drawn page. */
export function Words({ file, page, size, near }: { file: File; page: number; size: [number, number]; near: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!near) return;
    const el = box.current!;
    let live = true;
    const fit = () => el.style.setProperty("--scale-factor", String(el.clientWidth / size[0]));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    void Promise.all([import("@/lib/doc"), import("@/lib/pdf")]).then(async ([{ openDoc }, { loadPdfjs }]) => {
      const pdfjs = await loadPdfjs();
      const pg = await (await openDoc(file)).getPage(page);
      const textContentSource = await pg.getTextContent();
      if (!live) return;
      el.replaceChildren();
      await new pdfjs.TextLayer({ textContentSource, container: el, viewport: pg.getViewport({ scale: 1 }) }).render();
      el.style.width = el.style.height = ""; // the page box decides, not pdf.js
    });
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [near, file, page, size]);
  return <div ref={box} className="textLayer" data-page={page} />;
}

/** What to do with selected words: copy, change or black out. */
export function SelectionBar() {
  const desk = useDesk();
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null);
  // the file on screen, for an answer that comes when another one may be open
  const open = useRef<File | null>(null);
  useEffect(() => {
    open.current = desk.file;
    return () => void (open.current = null);
  }, [desk.file]);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const s = getSelection();
        const from = s?.anchorNode?.parentElement?.closest(".textLayer");
        if (!s || s.isCollapsed || !from || !s.toString().trim()) return setAt(null);
        const r = s.getRangeAt(0).getBoundingClientRect();
        setAt({ x: Math.min(innerWidth - 150, Math.max(150, r.left + r.width / 2)), y: r.bottom, text: s.toString() });
      }, 180);
    };
    document.addEventListener("selectionchange", look);
    addEventListener("scroll", look, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", look);
      removeEventListener("scroll", look, true);
    };
  }, []);

  if (!at) return null;

  // From the selected letters, not from where they are on screen: a long passage has scrolled away.
  const marks = async (): Promise<Hit[]> => {
    const range = getSelection()!.getRangeAt(0);
    const parts: { page: number; from: [number, number]; to: [number, number] }[] = [];
    for (const layer of document.querySelectorAll<HTMLElement>(".textLayer")) {
      if (!range.intersectsNode(layer)) continue;
      const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      let part: (typeof parts)[number] | null = null;
      for (let n = 0, node = walk.nextNode() as Text | null; node; n++, node = walk.nextNode() as Text | null) {
        if (!range.intersectsNode(node)) continue;
        const a = node === range.startContainer ? range.startOffset : 0;
        const b = node === range.endContainer ? range.endOffset : node.length;
        if (b <= a) continue;
        part ??= { page: Number(layer.dataset.page), from: [n, a], to: [n, b] };
        part.to = [n, b];
      }
      if (part) parts.push(part);
    }
    const { boxesFor, exactWords, withRoom } = await import("@/lib/text");
    const hits = await Promise.all(
      parts.map(async ({ page, from, to }): Promise<Hit> => {
        const words = await exactWords(desk.file!, page);
        // the text layer holds the pieces of the page one by one, in the same order
        const span: [number, number] = [words.pieces[from[0]].start + from[1], words.pieces[to[0]].start + to[1]];
        return { page, text: words.text.slice(...span).replace(/\s+/g, " ").trim(), boxes: withRoom(words, boxesFor(words, ...span)) };
      })
    );
    return hits;
  };
  const act = async (tool: "redact" | "edit-text") => {
    // words without a sure place go along to be named there
    const m = (await marks()).filter((h) => h.boxes.length || (tool === "redact" && h.text));
    if (!m.length || open.current !== desk.file) return;
    desk.intent.current = tool === "redact" ? { tool, marks: m } : { tool, page: m[0].page, x: m[0].boxes[0].x, y: m[0].boxes[0].y + m[0].boxes[0].h / 2 };
    getSelection()?.removeAllRanges();
    void desk.go(tool);
  };

  return (
    <div className="select-bar fade-in" style={{ left: at.x, top: Math.min(innerHeight - 130, at.y + 10) }} onPointerDown={(e) => e.preventDefault()}>
      <button
        onClick={async () => {
          const { copyText } = await import("./Workspace");
          desk.toast((await copyText(at.text)) ? "Copied" : "This browser blocked copying");
        }}
      >
        Copy
      </button>
      <button onClick={() => void act("edit-text")}>Change</button>
      <button onClick={() => void act("redact")}>Black out</button>
    </div>
  );
}

/** The part of the page under a finger, enlarged above it. */
export function Loupe({ canvas, at }: { canvas: HTMLCanvasElement | null; at: { x: number; y: number; clientX: number; clientY: number } | null }) {
  const lens = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = lens.current;
    if (!c || !canvas || !at) return;
    const g = c.getContext("2d")!;
    const shown = canvas.getBoundingClientRect().width;
    const zoom = 1.9;
    const span = (c.width / 2 / zoom) * (canvas.width / shown); // canvas pixels across the lens (drawn at 2x)
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(canvas, at.x * canvas.width - span / 2, at.y * canvas.height - span / 2, span, span, 0, 0, c.width, c.height);
    g.strokeStyle = "#3461d4";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(c.width / 2, c.height / 2 - 22);
    g.lineTo(c.width / 2, c.height / 2 + 22);
    g.moveTo(c.width / 2 - 22, c.height / 2);
    g.lineTo(c.width / 2 + 22, c.height / 2);
    g.stroke();
  }, [canvas, at]);
  if (!at) return null;
  const below = at.clientY < 170;
  return <canvas ref={lens} width={248} height={248} className="loupe" style={{ left: Math.min(innerWidth - 70, Math.max(70, at.clientX)), top: at.clientY + (below ? 100 : -100) }} aria-hidden="true" />;
}
