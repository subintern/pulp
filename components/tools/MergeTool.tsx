"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { cardsOf, ChosenPages, LostNote, PageDeck, TileButton, type Card } from "@/components/PageDeck";
import { Sheet } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note, Segment } from "@/components/ui";
import { baseName, fileId, kindOf, type DocInfo } from "@/lib/files";
import { formatSize } from "@/lib/pdf";
import { bytesOf, engine } from "@/lib/engine";
import { explain } from "@/lib/say";
import { getInfo } from "@/lib/doc";
import { useTouchReorder } from "@/lib/use-touch-reorder";

export function MergeTool() {
  return <Workspace slug="merge">{() => <Join />}</Workspace>;
}

function Join() {
  const desk = useDesk();
  const { setFiles, toast } = desk;
  // every open PDF and photo joins, except the ones left out here (they stay open)
  const [out, setOut] = useKept<Set<number>>("merge.out", new Set());
  const files = useMemo(() => desk.files.filter((f) => !out.has(fileId(f)) && ["pdf", "image"].includes(kindOf(f))), [desk.files, out]);
  const left = desk.files.filter((f) => out.has(fileId(f)));
  const job = useJob();
  const [view, setView] = useState<"files" | "pages">("files");
  const [infos, setInfos] = useState<Map<File, DocInfo>>(new Map());
  // pages the visitor turned, moved or deleted, in their order; null: every page as it came
  const [cards, setCards] = useKept<Card[] | null>("merge.cards", null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const drag = useRef<number | null>(null);
  const order = (next: File[]) => {
    const list = [...next, ...desk.files.filter((f) => !next.includes(f))];
    setFiles(list);
    setCards((old) => old && old.toSorted((a, b) => list.indexOf(a.file) - list.indexOf(b.file)));
  };

  // photos join as one page each: turn them into PDFs as they arrive
  useEffect(() => {
    const photo = files.find((f) => kindOf(f) === "image");
    if (!photo) return;
    const stop = new AbortController();
    engine("photos", { files: [photo] }, stop.signal)
      .then((bytes) => setFiles(desk.files.map((f) => (f === photo ? new File([bytes as BlobPart], `${baseName(photo.name)}.pdf`, { type: "application/pdf" }) : f))))
      .catch((e) => {
        if (stop.signal.aborted) return;
        setOut((o) => new Set(o).add(fileId(photo)));
        toast(explain(e));
      });
    return () => stop.abort();
  }, [files, desk.files, setFiles, setOut, toast]);

  useEffect(() => {
    let live = true;
    void Promise.all(files.filter((f) => kindOf(f) === "pdf").map(async (f) => [f, await getInfo(f)] as const)).then((all) => live && setInfos(new Map(all))).catch(() => {}); // useInfo says what could not be loaded
    return () => {
      live = false;
    };
  }, [files]);

  const ready = files.every((f) => infos.has(f));
  const bad = files.filter((f) => {
    const i = infos.get(f);
    return i && (i.locked || i.restricted || i.broken);
  });
  // a file without cards goes in front of the files that come after it
  const all = (cards ?? []).filter((c) => files.includes(c.file));
  files.forEach((f, i) => {
    if (all.some((c) => c.file === f)) return;
    const at = all.findIndex((c) => files.indexOf(c.file) > i);
    all.splice(at < 0 ? all.length : at, 0, ...cardsOf(f, infos.get(f)?.sizes ?? [], `${fileId(f)}-`));
  });
  const kept = all.filter((c) => !c.gone);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= files.length) return;
    const next = [...files];
    next.splice(to, 0, ...next.splice(from, 1));
    order(next);
  };
  const touch = useTouchReorder(move);
  const remove = (i: number) => {
    const before = out;
    setOut(new Set(out).add(fileId(files[i])));
    toast(`Left out ${files[i].name}`, { label: "Undo", run: () => setOut(before) });
  };

  const run = () =>
    job.start(async (ctx) => {
      ctx.progress("Joining", 0);
      const sources = await Promise.all(files.map(bytesOf));
      const pages = kept.map((c) => ({ src: files.indexOf(c.file), page: c.page - 1, turn: c.turn % 360 }));
      const bytes = await engine("rebuild", { sources, pages }, ctx.signal, (d, t) => ctx.progress("Joining", d / t));
      desk.commit(new File([bytes as BlobPart], "joined.pdf", { type: "application/pdf" }), {
        slug: "merge",
        edit: "merge",
        from: files,
        title: `${files.length} files joined, ${kept.length} pages`,
      });
    });

  const deck = { cards: all, onChange: setCards, selected, onSelect: setSelected };
  return (
    <Layout
      mode="flow"
      stage={
        view === "pages" ? (
          <PageDeck {...deck} />
        ) : (
          <ol className="grid grid-cols-1 gap-2.5 p-3 sm:p-5">
            {files.map((f, i) => {
              const info = infos.get(f);
              const pages = kept.filter((c) => c.file === f).length;
              return (
                <li
                  key={fileId(f)}
                  className="tile !flex-row items-center gap-4 !bg-[var(--raised)] !p-2.5"
                  style={{ borderColor: "hsl(var(--border))", gap: 14 }}
                  data-lift={touch.lifted === i}
                  draggable
                  onDragStart={() => (drag.current = i)}
                  onDragEnter={() => {
                    if (drag.current === null) return;
                    move(drag.current, i);
                    drag.current = i;
                  }}
                  onDragOver={(e) => drag.current !== null && e.preventDefault()}
                  onDragEnd={() => (drag.current = null)}
                  {...touch.bind(i)}
                >
                  <div className="grid h-[74px] w-[58px] shrink-0 sm:h-[92px] sm:w-[74px] place-items-center overflow-hidden">
                    {info && info.pages > 0 && <Sheet file={f} page={1} size={info.sizes[0]} style={{ width: `${Math.min(1, info.sizes[0][0] / info.sizes[0][1] / 0.8) * 100}%` }} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15.5px] font-semibold">{f.name}</div>
                    <div className="text-[13.5px] tabular-nums text-muted-foreground">
                      {info ? (info.locked || info.restricted ? "Locked" : info.broken ? "Does not open" : `${pages} ${pages === 1 ? "page" : "pages"}`) : "Reading"}, {formatSize(f.size)}
                    </div>
                  </div>
                  <span className="flex max-sm:-mr-3 max-sm:flex-col">
                    <TileButton icon="arrow-up" label={`Move ${f.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)} />
                    <TileButton icon="arrow-down" label={`Move ${f.name} down`} disabled={i === files.length - 1} onClick={() => move(i, i + 1)} />
                  </span>
                  <TileButton icon="trash-2" label={`Leave out ${f.name}`} disabled={files.length === 1} onClick={() => remove(i)} />
                </li>
              );
            })}
            <li>
              <button className="btn w-full" style={{ height: 56, borderStyle: "dashed" }} onClick={desk.pick}>
                <Icon name="plus" size={18} /> Add files
              </button>
            </li>
            {left.length > 0 && (
              <li>
                <button className="btn w-full" onClick={() => setOut(new Set())}>
                  <span className="truncate">Put back {left.length === 1 ? left[0].name : `${left.length} files`}</span>
                </button>
              </li>
            )}
          </ol>
        )
      }
      act={
        <Act
          job={job}
          extra={view === "pages" ? <ChosenPages {...deck} /> : undefined}
          label={files.length > 1 ? `Join ${files.length} files` : "Join"}
          disabled={!ready || bad.length > 0 || kept.length === 0 || files.length < 2}
          why={bad.length ? `${bad[0].name} is locked or damaged. Leave it out to join the rest.` : files.length < 2 ? "Add at least one more file." : undefined}
          onRun={run}
        />
      }
    >
      <PanelHead slug="merge" />
      <Segment
        label="Order by"
        value={view}
        options={[
          { value: "files", label: "Whole files" },
          { value: "pages", label: "Single pages" },
        ]}
        onChange={setView}
      />
      {view === "files" ? <Note>The top file comes first.</Note> : <Note>Drag pages into order, or choose some to turn or delete.</Note>}
      {ready && files.length > 1 && <LostNote files={files} />}
    </Layout>
  );
}
