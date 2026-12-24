"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { ToolRow } from "@/components/Finder";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Note } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { loadPdfjs } from "@/lib/pdf";
import { bytesOf, engine } from "@/lib/engine";
import { openDoc } from "@/lib/doc";
import { tool } from "@/lib/tools";

interface Run {
  id: string;
  page: number;
  text: string;
  /** start of the line in PDF points */
  x: number;
  y: number;
  size: number;
  width: number;
  font: "sans" | "serif" | "mono";
  /** where it shows, as fractions of the page */
  box: { left: number; top: number; width: number; height: number };
}

const FACES = { sans: "Helvetica, Arial, sans-serif", serif: "Times, 'Times New Roman', serif", mono: "Courier, 'Courier New', monospace" };

export function EditTextTool() {
  return <Workspace slug="edit-text">{({ file, info }) => (info ? <EditText file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="edit-text" /></Layout>)}</Workspace>;
}

/** The lines of a page. PDFs often store one line in pieces; they are joined here. */
async function readRuns(file: File, page: number): Promise<Run[]> {
  const pdfjs = await loadPdfjs();
  const pg = await (await openDoc(file)).getPage(page + 1);
  const vp = pg.getViewport({ scale: 1 });
  const { items, styles } = await pg.getTextContent();
  const runs: Run[] = [];
  for (const [i, it] of items.entries()) {
    if (!("str" in it) || !it.str.trim()) continue;
    const t = it.transform as number[];
    const size = Math.hypot(t[0], t[1]);
    const family = styles[it.fontName]?.fontFamily;
    const font = family === "monospace" ? "mono" : family === "serif" ? "serif" : "sans";
    const last = runs.at(-1);
    const gap = last ? t[4] - (last.x + last.width) : 0;
    if (last && t[1] === 0 && Math.abs(last.y - t[5]) < 0.5 && Math.abs(last.size - size) < 0.1 && last.font === font && gap > -size * 0.3 && gap < size * 1.2) {
      last.text += (gap > size * 0.15 && !last.text.endsWith(" ") && !it.str.startsWith(" ") ? " " : "") + it.str;
      last.width = t[4] + it.width - last.x;
      last.box.width = last.width / vp.width;
      continue;
    }
    const d = pdfjs.Util.transform(vp.transform, t) as number[];
    const height = Math.hypot(d[2], d[3]);
    runs.push({
      id: `${page}:${i}`, page, text: it.str, x: t[4], y: t[5], size, width: it.width, font,
      box: { left: d[4] / vp.width, top: (d[5] - height) / vp.height, width: it.width / vp.width, height: (height * 1.22) / vp.height },
    });
  }
  return runs;
}

function EditText({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const job = useJob();
  // words picked on the page before coming here
  const [picked] = useState(() => {
    const i = desk.intent.current;
    if (i?.tool !== "edit-text") return null;
    desk.intent.current = null;
    return i;
  });
  const [at, setAt] = useState((picked?.page ?? 1) - 1);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [edits, setEdits] = useState<Map<string, { run: Run; text: string }>>(new Map());

  useEffect(() => {
    let live = true;
    setRuns(null);
    void readRuns(file, at).then((r) => live && setRuns(r));
    return () => {
      live = false;
    };
  }, [file, at]);

  useEffect(() => {
    if (!picked || !runs || at !== picked.page - 1) return;
    const hit = runs.find(({ box: b }) => picked.y >= b.top && picked.y <= b.top + b.height && picked.x >= b.left - 0.01 && picked.x <= b.left + b.width);
    if (hit) document.getElementById(`run-${hit.id}`)?.focus();
  }, [picked, runs, at]);

  const edit = (run: Run, text: string) =>
    setEdits((old) => {
      const next = new Map(old);
      if (text === run.text) next.delete(run.id);
      else next.set(run.id, { run, text });
      return next;
    });

  const run = () =>
    job.start(async (ctx) => {
      const list = [...edits.values()].map(({ run: r, text }) => ({ page: r.page, x: r.x, y: r.y, size: r.size, width: r.width, font: r.font, text }));
      const bytes = await engine("retype", { bytes: await bytesOf(file), edits: list }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "edit-text", edit: "edit-text", title: `${list.length} ${list.length === 1 ? "line" : "lines"} changed` });
    });

  return (
    <Layout
      mode="flow"
      reading
      stage={
        <OnePage file={file} info={info} at={at} onAt={setAt} marks={(p) => [...edits.values()].some((e) => e.run.page === p)}>
          {([w]) =>
            runs?.map((r) => {
              const now = edits.get(r.id)?.text ?? r.text;
              return (
                <input
                  key={r.id}
                  id={`run-${r.id}`}
                  className="type-run"
                  data-changed={now !== r.text}
                  aria-label={`Text: ${r.text}`}
                  value={now}
                  spellCheck={false}
                  onChange={(e) => edit(r, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") edit(r, r.text);
                  }}
                  style={{
                    left: `${r.box.left * 100}%`,
                    top: `${r.box.top * 100}%`,
                    width: `${Math.max(r.box.width * (now === r.text ? 1.01 : Math.max(1.02, now.length / Math.max(1, r.text.length) + 0.08)), 0.02) * 100}%`,
                    height: `${r.box.height * 100}%`,
                    fontSize: `${(r.size / w) * 100}cqw`,
                    fontFamily: FACES[r.font],
                  }}
                />
              );
            })
          }
        </OnePage>
      }
      act={<Act job={job} label={edits.size ? `Change ${edits.size} ${edits.size === 1 ? "line" : "lines"}` : "Change the text"} disabled={!edits.size} why="Click a line and type." onRun={run} />}
    >
      <PanelHead slug="edit-text" />
      {runs?.length === 0 ? (
        <>
          <Note>This page has no text to change: it is a picture.</Note>
          <ToolRow card tool={tool("ocr")} />
        </>
      ) : (
        <Note>Changed lines are printed in Helvetica, Times or Courier on white, whichever is closest. They look best on a plain page.</Note>
      )}
      {edits.size > 0 && (
        <button className="btn w-fit" onClick={() => setEdits(new Map())}>
          Put the old text back
        </button>
      )}
    </Layout>
  );
}
