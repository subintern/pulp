"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useDesk } from "./Desk";
import { Icon } from "./ui";
import { GROUPS, searchTools, TOOLS, type Group, type Tool } from "@/lib/tools";

export const GROUP_TINT: Record<Group, string> = {
  smaller: "yellow",
  join: "blue",
  pages: "yellow",
  convert: "green",
  protect: "rose",
  read: "blue",
};

export function ToolRow({ tool, why, card, at, then }: { tool: Tool; why?: string; card?: boolean; at?: boolean; then?: string }) {
  const desk = useDesk();
  return (
    <Link
      href={`/${tool.slug}`}
      prefetch={false}
      className={card ? "row next" : "row"}
      data-at={at}
      data-tool={tool.slug}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        void desk.go(tool.slug, then);
      }}
    >
      <span className="row-icon" style={{ "--tint": `var(--tint-${GROUP_TINT[tool.group]})` } as React.CSSProperties}>
        <Icon name={tool.icon} size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="font-medium">{tool.name}</span>
        {why && <small>{why}</small>}
      </span>
      {card && <Icon name="chevron-right" size={18} className="text-muted-foreground" />}
    </Link>
  );
}

/** Search in plain words, with every tool grouped underneath. */
export function Finder({ wide }: { wide?: boolean }) {
  const desk = useDesk();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const found = useMemo(() => searchTools(query), [query]);
  const searching = query.trim().length > 0;
  const hits = found.missing ? found.tools.toSpliced(found.missing.at, 0, found.missing.tool) : found.tools;

  const onKey = (e: KeyboardEvent) => {
    if (!searching) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length));
    } else if (e.key === "Enter" && hits[at]) {
      void desk.go(hits[at].slug);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
    }
  };

  return (
    <div>
      <div className={`relative ${wide ? "mx-auto max-w-[560px]" : ""}`}>
        <Icon name="search" size={19} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          className="field [&::-webkit-search-cancel-button]:hidden"
          style={{ paddingLeft: 44, minHeight: 52, borderRadius: 999 }}
          placeholder="What do you want to do?"
          aria-label="Find a tool"
          autoComplete="off"
          enterKeyHint="go"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
        />
        {searching && (
          <button type="button" aria-label="Clear search" className="icon-btn absolute right-1 top-1" onClick={() => setQuery("")}>
            <Icon name="x" size={18} />
          </button>
        )}
      </div>
      {/* the coloured row is what Enter opens: a screen reader hears its name */}
      <p role="status" className="sr-only">
        {searching && found.missing?.at === at && `${found.missing.say} ${found.missing.why} `}
        {searching && (hits[at] ? `${hits[at].name}, ${at + 1} of ${hits.length}` : "Nothing found")}
      </p>

      {searching ? (
        // the room below lets the last ones scroll out from behind the keyboard of a phone
        <div className={`mt-4 ${wide ? "mx-auto max-w-[560px]" : "pointer-coarse:pb-[50dvh]"}`}>
          {hits.map((t, i) => (
            <Fragment key={t.slug}>
              {i === found.missing?.at && (
                <p className="my-2 px-2 text-[15px]">
                  <span className="font-semibold">{found.missing.say}</span> <span className="text-muted-foreground">{found.missing.why}</span>
                </p>
              )}
              <ToolRow tool={t} at={i === at} />
            </Fragment>
          ))}
          {!hits.length && (
            <p className="px-2 text-[15px] text-muted-foreground">
              Nothing here does “{query.trim()}”. Try a plain word such as “join”, “email” or “photo”.
            </p>
          )}
        </div>
      ) : (
        <div className={wide ? "mt-9 gap-x-8 sm:columns-2 lg:columns-3" : "mt-5 grid gap-6"}>
          {GROUPS.map((g) => (
            <section key={g.id} aria-labelledby={`g-${g.id}`} className={wide ? "break-inside-avoid pb-8" : undefined}>
              <h2 id={`g-${g.id}`} className={`px-2 font-display font-bold ${wide ? "mb-2 text-[19px]" : "mb-1 text-[16px]"}`}>
                {g.name}
              </h2>
              {TOOLS.filter((t) => t.group === g.id).map((t) => (
                <ToolRow key={t.slug} tool={t} />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** The same list on top of a tool, from the Tools button or "/". */
export function FinderDialog() {
  const { finder, setFinder } = useDesk();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (finder && !d.open) d.showModal();
    // showModal() gives the focus to Close; on a phone the search field would bring up the keyboard
    if (finder && matchMedia("(pointer: fine)").matches) d.querySelector("input")?.focus();
    if (!finder && d.open) d.close();
  }, [finder]);
  return (
    <dialog
      ref={ref}
      className="sheet-dialog"
      aria-label="All tools"
      onClose={() => setFinder(false)}
      onClick={(e) => e.target === e.currentTarget && setFinder(false)}
    >
      {finder && (
        <div className="overflow-y-auto overscroll-contain p-4 pb-8 sm:p-6">
          <div className="mb-3 flex items-center justify-between">
            <p className="px-2 font-display text-[20px] font-bold">Tools</p>
            <button className="icon-btn" aria-label="Close" onClick={() => setFinder(false)}>
              <Icon name="x" />
            </button>
          </div>
          <Finder />
        </div>
      )}
    </dialog>
  );
}
