"use client";

import { useEffect, useState } from "react";
import { useDesk, useInfo } from "@/components/Desk";
import { Sheet } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { kindOf } from "@/lib/files";
import { openDoc } from "@/lib/doc";
import { heldTexts } from "@/lib/scanner";
import { pagesOf } from "@/lib/text";

interface Sentence {
  page: number;
  text: string;
}

interface Diff {
  page: number;
  added: string[];
  removed: string[];
}

export function CompareTool() {
  return <Workspace slug="compare">{() => <Compare />}</Workspace>;
}

/** What a page says, in its text, form fields and comments. `bare`: next to no text, so a picture or a blank page. */
async function read(file: File, page: number): Promise<{ all: Sentence[]; bare: boolean }> {
  const doc = await openDoc(file);
  if (page > doc.numPages) return { all: [], bare: false };
  const pg = await doc.getPage(page);
  const { items } = await pg.getTextContent();
  const text = items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ").trim();
  const said = [...text.split(/(?<=[.!?])\s+/).filter(Boolean), ...heldTexts(await pg.getAnnotations())];
  return { all: said.map((text) => ({ page, text })), bare: text.replace(/\s/g, "").length < 20 };
}

/** The sentences that `other` does not have, or not as often: on the same page, or anywhere. */
function extra(all: Sentence[], other: Sentence[], samePage: boolean): Sentence[] {
  const key = (s: Sentence) => (samePage ? `${s.page} ${s.text}` : s.text);
  const left = new Map<string, number>();
  for (const s of other) left.set(key(s), (left.get(key(s)) ?? 0) + 1);
  return all.filter((s) => {
    const n = left.get(key(s)) ?? 0;
    left.set(key(s), n - 1);
    return n < 1;
  });
}

function Compare() {
  const desk = useDesk();
  const job = useJob();
  const [a, b] = desk.files.filter((f) => kindOf(f) === "pdf");
  const [diffs, setDiffs] = useState<{ pages: number; list: Diff[]; same: string; bare: string[] } | null>(null);
  useEffect(() => setDiffs(null), [a, b]);

  const run = () =>
    job.start(async (ctx) => {
      const pages = Math.max((await openDoc(a)).numPages, (await openDoc(b)).numPages);
      const old: Sentence[] = [];
      const now: Sentence[] = [];
      const bare: [number[], number[]] = [[], []];
      for (let page = 1; page <= pages; page++) {
        ctx.signal.throwIfAborted();
        ctx.progress(`Page ${page} of ${pages}`, (page - 1) / pages);
        for (const [i, [file, all]] of ([[a, old], [b, now]] as const).entries()) {
          const found = await read(file, page);
          all.push(...found.all);
          if (found.bare) bare[i].push(page);
        }
      }
      // what stayed on its page goes first, then what only moved to another one
      const [out, into] = [extra(old, now, true), extra(now, old, true)];
      const [removed, added] = [extra(out, into, false), extra(into, out, false)];
      const list: Diff[] = [];
      for (let page = 1; page <= pages; page++) {
        const [r, d] = [removed, added].map((all) => all.filter((s) => s.page === page).map((s) => s.text));
        if (r.length || d.length) list.push({ page, removed: r, added: d });
      }
      const unread = bare.flatMap((p, i) => (p.length ? `${pagesOf(p)} of the ${i ? "new" : "old"} PDF` : []));
      const same = !old.length && !now.length ? "No words to compare" : old.some((s, i) => s.text !== now[i]?.text) ? "The same sentences, in another order" : unread.length ? "No difference found" : "The text is the same";
      setDiffs({ pages, list, same, bare: unread });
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
      <PanelHead slug="compare" title={diffs ? (diffs.list.length ? `${diffs.list.length} of ${diffs.pages} pages differ` : diffs.same) : undefined} />
      {diffs && diffs.bare.length > 0 && <Note>pulp sees next to no words on {diffs.bare.join(" and ")}. Compare them yourself.</Note>}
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
