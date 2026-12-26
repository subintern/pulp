"use client";

import { useEffect, useRef, useState } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { ToolRow } from "@/components/Finder";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Note } from "@/components/ui";
import { fileId, type DocInfo } from "@/lib/files";
import { loadPdfjs } from "@/lib/pdf";
import { bytesOf, engine } from "@/lib/engine";
import { pdfText, type TextLine } from "@/lib/pdf-text";
import { explain, Say } from "@/lib/say";
import { openDoc } from "@/lib/doc";
import { tool } from "@/lib/tools";

interface Run {
  id: string;
  page: number;
  text: string;
  /** where it shows, as fractions of the page */
  box: { left: number; top: number; width: number; height: number };
  size: number;
  /** the page's own font as pdf.js loaded it, for typing */
  family: string;
  /** the line for the text engine; without it only the older way can change this text */
  line?: number;
  /** start of the line in PDF points and the degrees it runs at, for the older way */
  old: { x: number; y: number; angle: number; size: number; width: number; font: "sans" | "serif" | "mono" };
}

export function EditTextTool() {
  return <Workspace slug="edit-text">{({ file, info }) => (info ? <EditText file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="edit-text" /></Layout>)}</Workspace>;
}

/** The lines pdf.js sees. PDFs often store one line in pieces; they are joined here. */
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
    const generic = styles[it.fontName]?.fontFamily ?? "sans-serif";
    const last = runs.at(-1);
    const gap = last ? t[4] - (last.old.x + last.old.width) : 0;
    if (last && t[1] === 0 && Math.abs(last.old.y - t[5]) < 0.5 && Math.abs(last.size - size) < 0.1 && gap > -size * 0.3 && gap < size * 1.2) {
      last.text += (gap > size * 0.15 && !last.text.endsWith(" ") && !it.str.startsWith(" ") ? " " : "") + it.str;
      last.old.width = t[4] + it.width - last.old.x;
      last.box.width = last.old.width / vp.width;
      continue;
    }
    const d = pdfjs.Util.transform(vp.transform, t) as number[];
    const height = Math.hypot(d[2], d[3]);
    runs.push({
      id: `${page}:${i}`, page, text: it.str, size,
      box: { left: d[4] / vp.width, top: (d[5] - height) / vp.height, width: it.width / vp.width, height: (height * 1.22) / vp.height },
      family: `"${it.fontName}", ${generic}`,
      old: { x: t[4], y: t[5], angle: (Math.atan2(t[1], t[0]) * 180) / Math.PI, size, width: it.width, font: generic === "monospace" ? "mono" : generic === "serif" ? "serif" : "sans" },
    });
  }
  return runs;
}

const plain = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

/** What a page writes, in its order, and which letters of it are invisible: scanner apps and pulp’s own Word tool lay the words behind a picture that way. */
async function readInk(file: File, page: number) {
  const { OPS } = await loadPdfjs();
  const pg = await (await openDoc(file)).getPage(page + 1);
  const { fnArray, argsArray } = await pg.getOperatorList();
  let text = "";
  let ink = ""; // one sign per letter: + shows, - does not
  let mode = 0;
  const saved: number[] = [];
  for (const [i, fn] of fnArray.entries()) {
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) saved.push(mode);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) mode = saved.pop() ?? mode;
    else if (fn === OPS.setTextRenderingMode) mode = argsArray[i][0] as number;
    else if (fn === OPS.showText) {
      for (const g of argsArray[i][0] as (number | null | { unicode: string })[]) {
        if (!g || typeof g === "number") continue;
        const letters = plain(g.unicode);
        text += letters;
        ink += (mode === 3 ? "-" : "+").repeat(letters.length);
      }
    }
  }
  pg.cleanup(); // the pictures that came along
  return { text, ink };
}

interface PageLines {
  runs: Run[];
  /** every line seen on the page is among them */
  all: boolean;
  /** the page is a picture and its words only lie behind it */
  behind: boolean;
}

/** The same lines, tied to the text engine's where it knows them. */
async function readLines(file: File, page: number, [w, h]: [number, number]): Promise<PageLines> {
  const seen = await readRuns(file, page);
  let lines: TextLine[];
  try {
    lines = await pdfText("lines", { bytes: await bytesOf(file), page });
  } catch (e) {
    if (notLoaded(e)) throw e;
    return { runs: seen, all: true, behind: false }; // the older way still works on this file
  }
  const { text, ink } = seen.length ? await readInk(file, page) : { text: "", ink: "" };
  const runs: Run[] = [];
  let from = 0;
  for (const l of lines) {
    // both go through the page in its own order; a line that is not found again counts as hidden when anything is
    const words = plain(l.text);
    const start = text.indexOf(words, from);
    if (start >= 0) from = start + words.length;
    if (l.blocked || (start < 0 ? ink : ink.slice(start, from)).includes("-")) continue; // new words behind a picture would not show
    const [x0, y0, x1, y1] = l.rect;
    const box = { left: x0 / w, top: y0 / h, width: (x1 - x0) / w, height: (y1 - y0) / h };
    const middle = box.top + box.height / 2;
    const twin = seen.find((r) => middle > r.box.top && middle < r.box.top + r.box.height && Math.abs(r.box.left - box.left) < 0.02);
    if (twin) runs.push({ ...twin, id: `${page}:line${l.id}`, text: l.text.trimEnd(), box, size: l.size, line: l.id });
  }
  // the engine does not list text in nested drawings
  const listed = seen.every(({ box: b }) => {
    const [x, y] = [b.left * w, (b.top + b.height / 2) * h];
    return lines.some(({ rect: [x0, y0, x1, y1] }) => x > x0 - 0.02 * w && x < x1 && y > y0 && y < y1);
  });
  return { runs, all: listed && runs.length === lines.length, behind: ink.includes("-") && !ink.includes("+") };
}

/** The connection dropped: that says nothing about the PDF, so it is no reason for the older way. */
const notLoaded = (e: unknown) => /^failed to load/.test((e as Error).message);

/** The engine's reason, out of the JSON it wraps around a failed edit. */
function refusal(e: unknown): string {
  const m = (e as Error).message ?? "";
  try {
    return String((JSON.parse(m) as { why: string }).why);
  } catch {
    return m;
  }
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
  // kept with the file, so undo and a detour bring them back
  const [edits, setEdits] = useKept<{ run: Run; text: string }[]>(`edit-text.${fileId(file)}`, []);
  const [at, setAt] = useState(picked ? picked.page - 1 : (edits[0]?.run.page ?? 0));
  const [found, setFound] = useState<PageLines | null>(null);
  const runs = found?.runs;
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    setFound(null);
    setError("");
    readLines(file, at, info.sizes[at]).then(
      (r) => live && setFound(r),
      (e) => live && setError(explain(e))
    );
    return () => {
      live = false;
    };
  }, [file, at, info, tries]);

  useEffect(() => {
    if (!picked || !runs || at !== picked.page - 1) return;
    const hit = runs.find(({ box: b }) => picked.y >= b.top && picked.y <= b.top + b.height && picked.x >= b.left - 0.01 && picked.x <= b.left + b.width);
    if (hit) document.getElementById(`run-${hit.id}`)?.focus();
  }, [picked, runs, at]);

  const edit = (run: Run, text: string) =>
    setEdits((old) => {
      const rest = old.filter((e) => e.run.id !== run.id);
      return text === run.text ? rest : [...rest, { run, text }];
    });

  const run = async (): Promise<File | false> => {
    let made = false as File | false;
    await job.start(async (ctx) => {
      const bytes = await bytesOf(file);
      ctx.progress("Changing the text");
      let next: Uint8Array | null = null;
      let covered = false;
      let note = "";
      if (edits.every((e) => e.run.line !== undefined)) {
        try {
          const done = await pdfText("edit", { bytes, edits: edits.map((e) => ({ page: e.run.page, index: e.run.line!, text: e.text })) }, ctx.signal);
          next = done.bytes;
          const other = done.report.edits.flatMap((e) => e.otherFonts);
          if (other.length) {
            const letters = [...new Set(other.flatMap((o) => [...o.chars]))].filter((c) => c.trim());
            note = `The PDF’s own font has no ${letters.slice(0, 8).map((c) => `“${c}”`).join(", ")}${letters.length > 8 ? " and others" : ""}, so a look-alike, ${[...new Set(other.map((o) => o.font))].join(" and ")}, was used for ${letters.length === 1 ? "it" : "those"}.`;
          }
          const { left } = done.report;
          if (left.length) {
            note += `${note && " "}${left.map((w) => `“${w}”`).join(", ")} ${left.length === 1 ? "is" : "are"} still in the file, outside the words on its pages: in its title, a bookmark, a note or a similar place.`;
          }
        } catch (e) {
          ctx.signal.throwIfAborted();
          if (notLoaded(e)) throw e;
          const why = refusal(e);
          const missing = /^(.*) isn't in this text's font/.exec(why)?.[1].replace(/^invalid_argument: /, "");
          if (missing) throw new Say(`No font here has ${missing}. Use other letters.`);
          const misspelt = /^(.*) would be misspelt$/.exec(why)?.[1];
          if (misspelt) throw new Say(`pulp can’t join ${misspelt} with the letters beside it yet. Use other letters.`);
          const beside = /^runs into (.*)$/.exec(why)?.[1];
          if (beside) throw new Say(`The new text is too long: it would cover ${beside}. Make it shorter.`);
        }
      }
      if (!next) {
        next = await engine("retype", { bytes, edits: edits.map(({ run: r, text }) => ({ page: r.page, ...r.old, text })) }, ctx.signal);
        covered = true;
        note = "pulp could not change the text itself in this PDF, so it covered the old words with white and printed the new ones on top. The old words are still inside the file. To take them out, black them out.";
      }
      const result = new File([next as BlobPart], file.name, { type: "application/pdf" });
      desk.commit(result, { slug: "edit-text", edit: "edit-text", title: `${edits.length} ${edits.length === 1 ? "line" : "lines"} changed`, note: note || undefined });
      if (!covered) made = result; // that the old words are still inside has to be read before the file goes anywhere
    });
    return made;
  };

  // leaving for another tool, or pressing Save, keeps the new text
  const { pending } = desk;
  const runRef = useRef(run);
  runRef.current = run;
  const changed = edits.length > 0;
  useEffect(() => {
    pending.current = changed ? () => runRef.current() : null;
  }, [changed, pending]);
  useEffect(() => () => void (pending.current = null), [pending]);

  return (
    <Layout
      mode="flow"
      reading
      stage={
        <OnePage file={file} info={info} at={at} onAt={setAt} marks={(p) => edits.some((e) => e.run.page === p)}>
          {([w]) =>
            runs?.map((r) => {
              const now = edits.find((e) => e.run.id === r.id)?.text ?? r.text;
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
                    fontFamily: r.family,
                  }}
                />
              );
            })
          }
        </OnePage>
      }
      act={<Act job={job} label={edits.length ? `Change ${edits.length} ${edits.length === 1 ? "line" : "lines"}` : "Change the text"} disabled={!edits.length} why={runs?.length ? "Click a line and type." : undefined} onRun={run} />}
    >
      <PanelHead slug="edit-text" />
      {error ? (
        <>
          <Note>{error}</Note>
          <button className="btn w-fit" onClick={() => setTries(tries + 1)}>
            Try again
          </button>
        </>
      ) : found?.behind ? (
        <Note>This page is a picture with invisible text behind it. New words would not show on the page, so its text can’t be changed here.</Note>
      ) : runs?.length === 0 && !found?.all ? (
        <Note>The text on this page can’t be changed here.</Note>
      ) : runs?.length === 0 ? (
        <>
          <Note>This page has no text to change: it is a picture or empty.</Note>
          <ToolRow card tool={tool("ocr")} />
        </>
      ) : (
        <Note>
          Click a line and type. It keeps its own font and place.
          {found?.all === false && " Not every line on this page can be changed; those that can’t do not react to a click."}
        </Note>
      )}
      {edits.length > 0 && (
        <button className="btn w-fit" onClick={() => setEdits([])}>
          Put the old text back
        </button>
      )}
    </Layout>
  );
}
