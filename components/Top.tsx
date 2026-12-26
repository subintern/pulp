"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import Bot from "./Bot";
import { useDesk, useInfo } from "./Desk";
import { Icon, Segment } from "./ui";
import { ThemeToggle } from "./theme/ThemeToggle";
import { formatSize } from "@/lib/pdf";
import { kindOf } from "@/lib/files";
import { DEFAULT_PALETTE, PALETTE_STORAGE_KEY, PALETTES } from "@/lib/themes";
import { TOOLS } from "@/lib/tools";

export function Top() {
  const desk = useDesk();
  const file = desk.arrival ? null : desk.file;
  return (
    <header>
      <div className="top">
        <Link
          href="/"
          className="brand"
          aria-label={file ? "pulp, all next steps" : "pulp"}
          onClick={(e) => {
            if (!file || e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            void desk.go("");
          }}
        >
          <Bot tint="yellow" size={27} mood={desk.busy ? "work" : desk.done ? "done" : "idle"} />
          pulp
        </Link>
        <div className="mx-auto hidden min-w-0 lg:block">{file && <DocBar />}</div>
        <div className="ml-auto flex items-center lg:ml-0">
          <button className="btn btn-sm max-sm:!w-11 max-sm:!px-0" style={{ height: 44 }} onClick={() => desk.setFinder(true)} aria-haspopup="dialog" aria-label="All tools">
            <Icon name="search" size={17} />
            <span className="max-sm:hidden">Tools</span>
          </button>
          <Look />
          <span className="grid h-11 w-11 place-items-center">
            <ThemeToggle />
          </span>
        </div>
      </div>
      {file && (
        <div className="px-3 pb-3 lg:hidden">
          <DocBar />
        </div>
      )}
    </header>
  );
}

/** Open files as tabs. The active one also says what it is, undoes and saves. */
function DocBar() {
  const desk = useDesk();
  const { file, files, active } = desk;
  const info = useInfo(file);
  const slug = usePathname().slice(1);
  const strip = useRef<HTMLDivElement>(null);
  const together = files.length > 1 && !!TOOLS.find((t) => t.slug === slug)?.many;
  useEffect(() => {
    strip.current?.querySelector("[data-doc]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active, files.length]);
  if (!file) return null;

  if (together) {
    return (
      <div className="doc">
        <div className="min-w-0 flex-1 pr-4 leading-tight" data-doc>
          <div className="text-[14.5px] font-semibold">{files.length} files open</div>
          <div className="text-[12.5px] tabular-nums text-muted-foreground">{formatSize(files.reduce((n, f) => n + f.size, 0))}</div>
        </div>
      </div>
    );
  }
  return (
    <nav ref={strip} className="tabs" aria-label="Open files">
      {files.map((f, i) =>
        i !== active ? (
          <button key={i} className="tab" disabled={desk.busy} onClick={() => void desk.setActive(i)}>
            {desk.isUnsaved(i) && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" role="img" aria-label="not saved" />}
            <span className="truncate">{f.name}</span>
          </button>
        ) : (
          <div key={i} className="doc" aria-current="page">
            <div className="min-w-0 flex-1 leading-tight" data-doc>
              <div className="truncate text-[14.5px] font-semibold">{f.name}</div>
              <div className="truncate text-[12.5px] tabular-nums text-muted-foreground">
                {info && info.pages > 0 && `${info.pages} ${info.pages === 1 ? "page" : "pages"} · `}
                {info?.locked && "locked · "}
                {formatSize(f.size)}
              </div>
            </div>
            {desk.canUndo && desk.done?.slug !== slug && (
              <button className="icon-btn sm:!w-auto sm:!px-3" onClick={desk.undo} aria-label="Undo the last step" disabled={desk.busy || desk.waiting}>
                <span className="flex items-center gap-1.5 text-[14px] font-medium">
                  <Icon name="undo-2" size={18} />
                  <span className="max-sm:hidden">Undo</span>
                </span>
              </button>
            )}
            {kindOf(f) === "pdf" && desk.unsaved && desk.done?.slug !== slug && (
              <button className="btn btn-sm" style={{ height: 42 }} onClick={() => void desk.save()} disabled={desk.busy}>
                Save
              </button>
            )}
            <button className="icon-btn" aria-label={`Close ${f.name}`} onClick={() => desk.close(i)} disabled={desk.busy}>
              <Icon name="x" size={19} />
            </button>
          </div>
        )
      )}
      <button className="icon-btn" aria-label="Open another file" title="Open another file" onClick={desk.pick} disabled={desk.busy}>
        <Icon name="plus" size={20} />
      </button>
    </nav>
  );
}

function applyPalette(id: string) {
  if (id === DEFAULT_PALETTE) document.documentElement.removeAttribute("data-palette");
  else document.documentElement.setAttribute("data-palette", id);
}

/** Colours: the nine subintern palettes, in light or dark. */
function Look() {
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(DEFAULT_PALETTE);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setPalette(document.documentElement.getAttribute("data-palette") ?? DEFAULT_PALETTE), []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open]);

  const choose = (id: string) => {
    setPalette(id);
    applyPalette(id);
    try { localStorage.setItem(PALETTE_STORAGE_KEY, id); } catch { /* keep the setting in memory */ }
  };
  const dark = resolvedTheme === "dark";

  return (
    <div ref={box} className="relative">
      <button ref={button} className="icon-btn" aria-label="Colours" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="palette" size={18} />
      </button>
      {open && (
        <div className="fade-in absolute right-0 top-12 z-40 w-[264px] rounded-[22px] border border-border bg-background p-3 shadow-[var(--shadow-md)]">
          <Segment
            label="Brightness"
            showLabel={false}
            value={dark ? "dark" : "light"}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            onChange={setTheme}
          />
          <div role="radiogroup" aria-label="Palette" className="mt-2 max-h-[50dvh] overflow-y-auto">
            {PALETTES.map((p) => (
              <button key={p.id} role="radio" aria-checked={palette === p.id} className="row" style={{ minHeight: 44, paddingLeft: 12 }} onClick={() => choose(p.id)}>
                <span className="flex-1 capitalize">{dark ? p.darkLabel : p.lightLabel}</span>
                {palette === p.id && <Icon name="check" size={18} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
