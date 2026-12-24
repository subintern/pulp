"use client";

import { useEffect, useState } from "react";
import { useDesk, useInfo } from "@/components/Desk";
import { Sheet } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { kindOf } from "@/lib/files";
import { openDoc } from "@/lib/doc";

interface Diff {
  page: number;
  added: string[];
  removed: string[];
}

export function CompareTool() {
  return <Workspace slug="compare">{() => <Compare />}</Workspace>;
}

async function sentences(file: File, page: number): Promise<string[]> {
  const doc = await openDoc(file);
  if (page > doc.numPages) return [];
  const { items } = await (await doc.getPage(page)).getTextContent();
  const text = items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ").trim();
  return text.split(/(?<=[.!?])\s+/).filter(Boolean);
}

function Compare() {
  const desk = useDesk();
  const job = useJob();
  const [a, b] = desk.files.filter((f) => kindOf(f) === "pdf");
  const [diffs, setDiffs] = useState<{ pages: number; list: Diff[] } | null>(null);
  useEffect(() => setDiffs(null), [a, b]);

  const run = () =>
    job.start(async (ctx) => {
      const pages = Math.max((await openDoc(a)).numPages, (await openDoc(b)).numPages);
      const list: Diff[] = [];
      for (let page = 1; page <= pages; page++) {
        ctx.signal.throwIfAborted();
        ctx.progress(`Page ${page} of ${pages}`, (page - 1) / pages);
        const [was, now] = [await sentences(a, page), await sentences(b, page)];
        const [old, fresh] = [new Set(was), new Set(now)];
        const removed = [...old].filter((s) => !fresh.has(s));
        const added = [...fresh].filter((s) => !old.has(s));
        if (removed.length || added.length) list.push({ page, added, removed });
      }
      setDiffs({ pages, list });
    });

  return (
    <Layout
      mode="flow"
      stage={
        diffs?.list.length ? (
          <div className="grid gap-4 p-4 lg:p-6">
            {diffs.list.map((d) => (
              <section key={d.page} className="card p-5 text-[15px] leading-relaxed">
                <h2 className="mb-2 font-display text-[16px] font-bold">Page {d.page}</h2>
                {d.removed.map((s, i) => (
                  <p key={`r${i}`} className="mt-2 rounded-xl px-3 py-2" style={{ background: "color-mix(in oklab, var(--tint-rose) 16%, transparent)" }}>
                    <del className="no-underline"><b>Removed</b> {s}</del>
                  </p>
                ))}
                {d.added.map((s, i) => (
                  <p key={`a${i}`} className="mt-2 rounded-xl px-3 py-2" style={{ background: "color-mix(in oklab, var(--tint-green) 20%, transparent)" }}>
                    <ins className="no-underline"><b>Added</b> {s}</ins>
                  </p>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <div className="grid gap-4 p-4 sm:grid-cols-2 lg:p-6">
            <Side file={a} title="Old" />
            {b ? (
              <Side file={b} title="New" />
            ) : (
              <button className="tile min-h-[220px] items-center !justify-center text-muted-foreground" style={{ borderStyle: "dashed", borderColor: "hsl(var(--border))" }} onClick={desk.pick}>
                <span className="grid justify-items-center gap-2 text-[15.5px] font-medium">
                  <Icon name="plus" size={28} />
                  Add the new version
                </span>
              </button>
            )}
          </div>
        )
      }
      act={<Act job={job} label="Compare" disabled={!a || !b} why="Add a second PDF." onRun={run} />}
    >
      <PanelHead slug="compare" title={diffs ? (diffs.list.length ? `${diffs.list.length} of ${diffs.pages} pages differ` : "The text is the same") : undefined} />
      {b && (
        <button className="btn w-fit" onClick={() => desk.setFiles([b, a, ...desk.files.filter((f) => f !== a && f !== b)])}>
          Swap old and new
        </button>
      )}
      <Note>Compares the words, sentence by sentence. Pictures and layout are not compared.</Note>
    </Layout>
  );
}

function Side({ file, title }: { file: File; title: string }) {
  const info = useInfo(file);
  return (
    <div className="grid content-start gap-2">
      <p className="truncate text-[14.5px]"><b>{title}</b> {file.name}</p>
      {info && info.pages > 0 && <Sheet file={file} page={1} size={info.sizes[0]} />}
    </div>
  );
}
