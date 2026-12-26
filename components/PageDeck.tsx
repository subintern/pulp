"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useDesk } from "./Desk";
import { Sheet } from "./Pages";
import { Icon, Note } from "./ui";
import { leftBehind } from "@/lib/doc";
import { fileId } from "@/lib/files";
import { useTouchReorder } from "@/lib/use-touch-reorder";

export interface Card {
  id: string;
  file: File;
  /** page number in its file, from 1 */
  page: number;
  size: [number, number];
  /** degrees added by the visitor; keeps growing so the turn never spins back */
  turn: number;
  gone: boolean;
}

const BOX = 0.78;

/** A page fitted into a fixed box, turned by any number of quarter turns. */
export function TurnedSheet({ file, page, size, turn }: { file: File; page: number; size: [number, number]; turn: number }) {
  const r = size[0] / size[1];
  const sideways = (turn / 90) % 2 !== 0;
  const shown = Math.min(1, (sideways ? 1 / r : r) / BOX);
  return (
    <div className="turned" style={{ aspectRatio: BOX }}>
      <Sheet
        file={file}
        page={page}
        size={size}
        style={{ width: `${shown * (sideways ? r : 1) * 100}%`, transform: `rotate(${turn}deg)`, transition: "transform 240ms var(--ease-out), width 240ms var(--ease-out)" }}
      />
    </div>
  );
}

/** Says what these files have that the new PDF, or each of `many`, will not have. */
export function LostNote({ files, many }: { files: File[]; many?: boolean }) {
  const [lost, setLost] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const found = new Set<string>();
      for (const f of files) for (const what of await leftBehind(f).catch(() => [])) found.add(what);
      if (live) setLost(["bookmarks", "page labels", "fillable fields"].filter((what) => found.has(what)));
    })();
    return () => {
      live = false;
    };
    // the same files come in a new list every time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files.map(fileId).join()]);
  return lost.length > 0 && <Note>{`The new ${many ? "files have" : "file has"} ${new Intl.ListFormat("en-GB").format(lost.map((what) => `no ${what}`))}.`}</Note>;
}

/** Bring pages back and leave alone what else has changed since they were deleted. */
const bringBack = (cards: Card[], ids: string[]) => cards.map((c) => (ids.includes(c.id) ? { ...c, gone: false } : c));

const plural = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/** Pages as tiles: pick, drag into order, turn, delete, look closer. */
export function PageDeck({
  cards,
  onChange,
  selected,
  onSelect,
}: {
  cards: Card[];
  onChange: (cards: Card[]) => void;
  selected: Set<string>;
  onSelect: (s: Set<string>) => void;
}) {
  const { toast } = useDesk();
  const drag = useRef<number | null>(null);
  const [lift, setLift] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const now = useRef(cards);
  now.current = cards;

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= cards.length) return;
    const next = [...cards];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const change = (i: number, patch: Partial<Card>) => onChange(cards.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onSelect(next);
  };
  const remove = (i: number) => {
    if (cards[i].gone) return change(i, { gone: false });
    change(i, { gone: true });
    toast(`Page ${i + 1} deleted`, { label: "Undo", run: () => onChange(bringBack(now.current, [cards[i].id])) });
  };
  // the chosen pages move together, once they are dropped
  const together = (i: number) => selected.size > 1 && selected.has(cards[i].id);
  const dropBlock = (from: number, target: number) => {
    const block = cards.filter((c) => selected.has(c.id));
    const rest = cards.filter((c) => !selected.has(c.id));
    // like a single page: going back it lands in front of the target, going on behind it
    rest.splice(cards.slice(0, target > from ? target + 1 : target).filter((c) => !selected.has(c.id)).length, 0, ...block);
    onChange(rest);
  };
  const { bind, lifted } = useTouchReorder(
    (from, to) => {
      if (!together(from)) return move(from, to);
      setOver(from === to ? null : to);
      return false;
    },
    (from) => {
      if (from !== null && over !== null) dropBlock(from, over);
      setOver(null);
    }
  );
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === " " || e.key === "Enter") toggle(cards[i].id);
    else if (e.metaKey || e.ctrlKey) return; // a shortcut of the browser, such as reload
    else if (e.key === "r") change(i, { turn: cards[i].turn + 90 });
    else if (e.key === "Delete" || e.key === "Backspace") remove(i);
    else if (e.altKey && e.key === "ArrowLeft") move(i, i - 1);
    else if (e.altKey && e.key === "ArrowRight") move(i, i + 1);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="grid-pages" data-few={cards.length <= 6 || undefined}>
        {cards.map((c, i) => (
          <div
            key={c.id}
            className="tile"
            draggable
            data-on={selected.has(c.id)}
            data-lift={lift === i || lifted === i}
            data-over={over === i}
            data-gone={c.gone}
            onClick={() => toggle(c.id)}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              drag.current = i;
              setLift(i);
            }}
            onDragEnter={() => {
              if (drag.current === null) return;
              if (drag.current === i) return setOver(null);
              if (together(drag.current)) return setOver(i);
              move(drag.current, i);
              drag.current = i;
              setLift(i);
            }}
            onDragOver={(e) => drag.current !== null && e.preventDefault()}
            onDrop={() => drag.current !== null && over !== null && dropBlock(drag.current, over)}
            onDragEnd={() => {
              drag.current = null;
              setLift(null);
              setOver(null);
            }}
            {...bind(i)}
          >
            <div role="checkbox" aria-checked={selected.has(c.id)} aria-label={`Page ${i + 1}${c.page !== i + 1 ? `, was page ${c.page}` : ""}${c.gone ? ", deleted" : ""}`} tabIndex={0} className="rounded-lg" onKeyDown={(e) => onKey(e, i)}>
              <TurnedSheet file={c.file} page={c.page} size={c.size} turn={c.turn} />
            </div>
            <div className="tile-foot">
              <span className={selected.has(c.id) ? "font-semibold text-accent" : "text-muted-foreground"}>{c.gone ? "Deleted" : i + 1}</span>
              <span className="-mr-2 flex">
                {!c.gone && (
                  <>
                    <TileButton icon="maximize-2" label={`Look closer at page ${i + 1}`} onClick={() => setZoom(i)} />
                    <TileButton icon="rotate-cw" label={`Turn page ${i + 1}`} onClick={() => change(i, { turn: c.turn + 90 })} />
                  </>
                )}
                <TileButton icon={c.gone ? "undo-2" : "trash-2"} label={c.gone ? `Bring back page ${i + 1}` : `Delete page ${i + 1}`} onClick={() => remove(i)} />
              </span>
            </div>
          </div>
        ))}
      </div>
      {zoom !== null && cards[zoom] && (
        <Closer
          card={cards[zoom]}
          label={`${zoom + 1} of ${cards.length}`}
          onClose={() => setZoom(null)}
          onStep={(d) => setZoom((z) => Math.min(cards.length - 1, Math.max(0, z! + d)))}
          onTurn={() => change(zoom, { turn: cards[zoom].turn + 90 })}
          onRemove={() => remove(zoom)}
        />
      )}
    </>
  );
}

export function TileButton({ icon, label, onClick, disabled }: { icon: "maximize-2" | "rotate-cw" | "trash-2" | "undo-2" | "x" | "arrow-up" | "arrow-down" | "arrow-left" | "arrow-right"; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="icon-btn"
      style={{ width: 40 }}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <Icon name={icon} size={17} />
    </button>
  );
}

/** Buttons for the chosen pages, shown in the panel. */
export function ChosenPages({ cards, onChange, selected, onSelect }: Parameters<typeof PageDeck>[0]) {
  const { toast } = useDesk();
  const now = useRef(cards);
  now.current = cards;
  const live = cards.filter((c) => selected.has(c.id) && !c.gone);
  if (!live.length) return null;
  const shift = (d: -1 | 1) => {
    const next = [...cards];
    const places = next.map((_, i) => i).filter((i) => selected.has(next[i].id));
    for (const i of d < 0 ? places : places.reverse()) {
      const other = next[i + d];
      if (other && !selected.has(other.id)) [next[i], next[i + d]] = [other, next[i]];
    }
    onChange(next);
  };
  return (
    <div className="fade-in mb-3 flex flex-wrap items-center gap-2">
      <span className="mr-auto text-[14.5px] font-semibold tabular-nums">{plural(live.length)}</span>
      {/* for those who cannot drag: a screen reader finds them, and they show when Tab gets here */}
      <span className="sr-only focus-within:not-sr-only focus-within:flex">
        <TileButton icon="arrow-left" label="Move earlier" onClick={() => shift(-1)} />
        <TileButton icon="arrow-right" label="Move later" onClick={() => shift(1)} />
      </span>
      <button className="btn btn-tight" onClick={() => onChange(cards.map((c) => (selected.has(c.id) ? { ...c, turn: c.turn + 90 } : c)))}>
        <Icon name="rotate-cw" size={17} /> Turn
      </button>
      <button
        className="btn btn-tight"
        onClick={() => {
          onChange(cards.map((c) => (selected.has(c.id) ? { ...c, gone: true } : c)));
          onSelect(new Set());
          toast(`${plural(live.length)} deleted`, { label: "Undo", run: () => onChange(bringBack(now.current, live.map((c) => c.id))) });
        }}
      >
        <Icon name="trash-2" size={17} /> Delete
      </button>
      <button className="btn btn-tight" onClick={() => onSelect(new Set())}>
        Clear
      </button>
    </div>
  );
}

function Closer({ card, label, onClose, onStep, onTurn, onRemove }: { card: Card; label: string; onClose: () => void; onStep: (d: number) => void; onTurn: () => void; onRemove: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const r = card.size[0] / card.size[1];
  const sideways = (card.turn / 90) % 2 !== 0;
  return (
    <dialog
      ref={ref}
      className="sheet-dialog !w-[min(1100px,calc(100vw-16px))]"
      style={{ height: "calc(100dvh - 16px)", margin: "auto", borderRadius: 26 }}
      aria-label={`Page ${label}`}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current!.close()}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey) return; // a shortcut of the browser, such as a bookmark
        if (e.key === "ArrowRight") onStep(1);
        else if (e.key === "ArrowLeft") onStep(-1);
        else if (e.key === "r") onTurn();
        else if (e.key === "Delete" || e.key === "d" || e.key === "x") onRemove();
      }}
    >
      <div className="flex items-center gap-1 p-2 pl-5">
        <span role="status" className="mr-auto text-[14.5px] font-semibold tabular-nums">{label}{card.gone && ", deleted"}</span>
        <TileButton icon="arrow-left" label="Previous page" onClick={() => onStep(-1)} />
        <TileButton icon="arrow-right" label="Next page" onClick={() => onStep(1)} />
        <TileButton icon="rotate-cw" label="Turn this page" onClick={onTurn} />
        <TileButton icon={card.gone ? "undo-2" : "trash-2"} label={card.gone ? "Bring this page back" : "Delete this page"} onClick={onRemove} />
        {/* closed by itself, the dialog gives the focus back to the page it came from */}
        <TileButton icon="x" label="Close" onClick={() => ref.current!.close()} />
      </div>
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-card p-4">
        <Sheet
          key={card.id}
          file={card.file}
          page={card.page}
          size={card.size}
          style={{ width: sideways ? `min(calc((100vw - 60px) * ${r}), calc(100dvh - 130px))` : `min(100%, calc((100dvh - 130px) * ${r}))`, transform: `rotate(${card.turn}deg)`, opacity: card.gone ? 0.3 : 1 }}
        />
      </div>
    </dialog>
  );
}

export function cardsOf(file: File, sizes: [number, number][], tag = ""): Card[] {
  return sizes.map((size, i) => ({ id: `${tag}${i + 1}`, file, page: i + 1, size, turn: 0, gone: false }));
}
