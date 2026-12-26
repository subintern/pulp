"use client";

import { useEffect, useRef, useState } from "react";
import { useDesk } from "@/components/Desk";
import { cardsOf, ChosenPages, PageDeck, type Card } from "@/components/PageDeck";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Pages } from "@/components/Pages";
import { Note } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { bytesOf, engine } from "@/lib/engine";
import { Say } from "@/lib/say";

export function OrganizeTool() {
  return <Workspace slug="organize">{({ file, info }) => (info ? <Organize key={file.name + file.lastModified + file.size} file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="organize" /></Layout>)}</Workspace>;
}

function Organize({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const { commit, pending } = desk;
  const job = useJob();
  const [cards, setCards] = useState<Card[]>(() => cardsOf(file, info.sizes));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const kept = cards.filter((c) => !c.gone);
  const gone = cards.length - kept.length;
  const turned = kept.filter((c) => c.turn % 360).length;
  const moved = kept.some((c, i) => i > 0 && c.page < kept[i - 1].page);
  const changed = gone > 0 || turned > 0 || moved;

  const run = async (): Promise<File | false> => {
    let made = false as File | false;
    await job.start(async (ctx) => {
      if (!kept.length) throw new Say("Keep at least one page.");
      const bytes = await engine("rebuild", { sources: [await bytesOf(file)], pages: kept.map((c) => ({ src: 0, page: c.page - 1, turn: c.turn % 360 })) }, ctx.signal);
      const next = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      const what = [gone && `${gone} deleted`, turned && `${turned} turned`, moved && "new order"].filter(Boolean).join(", ");
      commit(next, { slug: "organize", edit: "organize", title: `${kept.length} ${kept.length === 1 ? "page" : "pages"}: ${what}` });
      made = next;
    });
    return made;
  };

  // leaving for another tool, or pressing Save, keeps these changes
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    pending.current = changed ? () => runRef.current() : null;
  }, [changed, pending]);
  useEffect(() => () => void (pending.current = null), [pending]);

  const deck = { cards, onChange: setCards, selected, onSelect: setSelected };
  return (
    <Layout
      mode="flow"
      stage={<PageDeck {...deck} />}
      act={
        <Act
          job={job}
          extra={<ChosenPages {...deck} />}
          label="Apply changes"
          disabled={!changed || !kept.length}
          why={kept.length ? undefined : "Keep at least one page."}
          onRun={run}
        />
      }
    >
      <PanelHead slug="organize" />
      <Note>
        <span className="pointer-coarse:hidden">Drag a page to move it. Click pages to choose several.</span>
        <span className="hidden pointer-coarse:inline">Hold a page, then drag it. Tap pages to choose several.</span>
      </Note>
      <button className="btn w-fit" disabled={!changed} onClick={() => setCards(cardsOf(file, info.sizes))}>
        Put everything back
      </button>
    </Layout>
  );
}
