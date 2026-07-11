"use client";

// herdr.dev-style theme picker. Opens with `/` or `t` (or the bottom-left pill).
// Arrow keys live-preview, Enter commits, Esc reverts, hover previews, click commits.
//
// Two axes (see lib/themes.ts): family is written to data-palette + persisted here;
// mode (.dark) is delegated to next-themes so the toggle and `dark:` Tailwind
// variants keep working. Selecting a "light"/"dark" entry sets both.

import { useTheme } from "next-themes";
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_PALETTE,
  PALETTES,
  PALETTE_ENTRIES,
  PALETTE_STORAGE_KEY,
  type Mode,
  type PaletteEntry,
} from "@/lib/themes";

const HINT_SEEN_KEY = "subintern-theme-hint-seen";

function applyDom(familyId: string, mode: Mode) {
  const root = document.documentElement;
  if (familyId === DEFAULT_PALETTE) root.removeAttribute("data-palette");
  else root.setAttribute("data-palette", familyId);
  root.classList.toggle("dark", mode === "dark");
  root.classList.toggle("light", mode === "light");
  root.style.colorScheme = mode;
}

function currentFamily(): string {
  if (typeof document === "undefined") return DEFAULT_PALETTE;
  return document.documentElement.getAttribute("data-palette") || DEFAULT_PALETTE;
}

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

const DARK_COUNT = PALETTES.length; // entries[0..DARK_COUNT-1] = dark section

export function ThemePicker() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [seen, setSeen] = useState(true);
  const committed = useRef<{ familyId: string; mode: Mode }>({
    familyId: DEFAULT_PALETTE,
    mode: "dark",
  });
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setMounted(true);
    try {
      setSeen(localStorage.getItem(HINT_SEEN_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const mode: Mode = resolvedTheme === "light" ? "light" : "dark";

  // Keep data-palette in sync with the saved family across mode changes (the
  // light/dark toggle only flips `.dark`). This makes toggling flip a palette to
  // its sibling — tokyo night <-> tokyo day — instead of resetting to subintern.
  useEffect(() => {
    let fam = DEFAULT_PALETTE;
    try {
      fam = localStorage.getItem(PALETTE_STORAGE_KEY) || DEFAULT_PALETTE;
    } catch {
      /* ignore */
    }
    const root = document.documentElement;
    if (fam === DEFAULT_PALETTE) root.removeAttribute("data-palette");
    else root.setAttribute("data-palette", fam);
  }, [resolvedTheme]);

  const entryIndex = useCallback((familyId: string, m: Mode) => {
    const i = PALETTE_ENTRIES.findIndex((e) => e.familyId === familyId && e.mode === m);
    return i < 0 ? 0 : i;
  }, []);

  const preview = useCallback((idx: number) => {
    const e = PALETTE_ENTRIES[idx];
    if (!e) return;
    setActive(idx);
    applyDom(e.familyId, e.mode);
    optionRefs.current[idx]?.scrollIntoView({ block: "nearest" });
    optionRefs.current[idx]?.focus();
  }, []);

  const commit = useCallback(
    (entry: PaletteEntry) => {
      applyDom(entry.familyId, entry.mode);
      try {
        localStorage.setItem(PALETTE_STORAGE_KEY, entry.familyId);
      } catch {
        /* ignore */
      }
      // hand mode back to next-themes so it persists + owns the class afterwards.
      setTheme(entry.mode);
      committed.current = { familyId: entry.familyId, mode: entry.mode };
      setOpen(false);
    },
    [setTheme],
  );

  const revert = useCallback(() => {
    const { familyId, mode: m } = committed.current;
    applyDom(familyId, m);
    setOpen(false);
  }, []);

  const openPicker = useCallback(() => {
    committed.current = { familyId: currentFamily(), mode };
    if (!seen) {
      setSeen(true);
      try {
        localStorage.setItem(HINT_SEEN_KEY, "1");
      } catch {
        /* ignore */
      }
    }
    setActive(entryIndex(committed.current.familyId, committed.current.mode));
    setOpen(true);
  }, [entryIndex, mode, seen]);

  // global keybinds
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.key === "/" || e.key === "t") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        if (open) revert();
        else openPicker();
        return;
      }
      if (!open) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        preview(Math.min(PALETTE_ENTRIES.length - 1, active + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        preview(Math.max(0, active - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        commit(PALETTE_ENTRIES[active]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        revert();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, active, preview, commit, revert, openPicker]);

  // focus the active option once the overlay mounts
  useEffect(() => {
    if (open) optionRefs.current[active]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pillLabel = useMemo(() => {
    const fam = currentFamily();
    const def = PALETTES.find((p) => p.id === fam) ?? PALETTES[0];
    return mode === "dark" ? def.darkLabel : def.lightLabel;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mounted, open]);

  if (!mounted) return null;

  return (
    <>
      {/* bottom-left pill — mouse/visual entry point */}
      <button
        type="button"
        onClick={() => (open ? revert() : openPicker())}
        title="Press / or t to switch theme"
        className={[
          "fixed bottom-4 left-4 z-30 inline-flex items-center gap-2 border px-2.5 py-1.5",
          "border-[var(--color-border)] bg-[var(--color-bg)]/90 backdrop-blur text-[var(--color-muted)] font-mono text-xs font-semibold",
          "transition-colors hover:border-accent hover:text-accent",
          seen ? "" : "animate-pulse",
        ].join(" ")}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span
          className="inline-block h-2 w-2"
          style={{
            background:
              "conic-gradient(hsl(var(--accent)) 25%, hsl(var(--primary)) 25% 50%, hsl(var(--muted-foreground)) 50% 75%, hsl(var(--destructive)) 75%)",
          }}
        />
        <span>{pillLabel}</span>
        <span className="text-[var(--color-muted)]/60 text-[0.65rem]">[/]</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/15 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) revert();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Theme switcher"
            className="flex max-h-[calc(100vh-4rem)] w-[min(480px,calc(100vw-2rem))] flex-col overflow-hidden border-2 border-accent bg-card font-mono text-card-foreground shadow-2xl"
          >
            <div className="px-4 pb-1 pt-3 text-sm font-bold tracking-wide">settings</div>
            <div className="flex items-center gap-1 border-b border-border px-4 pb-2.5 text-xs font-semibold text-muted-foreground">
              <span className="bg-accent px-2 py-0.5 text-accent-foreground">theme</span>
            </div>

            <div role="listbox" aria-label="Themes" className="flex-1 overflow-y-auto px-2.5 py-3">
              <Separator label="dark" />
              {PALETTE_ENTRIES.slice(0, DARK_COUNT).map((entry, i) => (
                <Option
                  key={`${entry.familyId}-${entry.mode}`}
                  entry={entry}
                  selected={active === i}
                  ref={(el) => {
                    optionRefs.current[i] = el;
                  }}
                  onMouseEnter={() => preview(i)}
                  onClick={() => commit(entry)}
                />
              ))}
              <Separator label="light" />
              {PALETTE_ENTRIES.slice(DARK_COUNT).map((entry, j) => {
                const i = DARK_COUNT + j;
                return (
                  <Option
                    key={`${entry.familyId}-${entry.mode}`}
                    entry={entry}
                    selected={active === i}
                    ref={(el) => {
                      optionRefs.current[i] = el;
                    }}
                    onMouseEnter={() => preview(i)}
                    onClick={() => commit(entry)}
                  />
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
              <span>
                <span className="font-bold">↑↓</span> select
              </span>
              <span className="inline-flex items-center gap-4">
                <span className="bg-accent px-1.5 py-0.5 font-bold text-accent-foreground">
                  ↵ apply
                </span>
                <button
                  type="button"
                  onClick={revert}
                  className="bg-secondary px-1.5 py-0.5 font-bold text-muted-foreground transition-colors hover:bg-border hover:text-foreground"
                >
                  esc close
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Separator({ label }: { label: string }) {
  return (
    <div className="pointer-events-none mt-1 flex select-none items-center gap-2 px-3 py-1 text-xs font-bold text-muted-foreground first:mt-0">
      <span>{label}</span>
      <span className="h-px flex-1 bg-border opacity-60" />
    </div>
  );
}

interface OptionProps {
  entry: PaletteEntry;
  selected: boolean;
  onMouseEnter: () => void;
  onClick: () => void;
}

const Option = forwardRef<HTMLButtonElement, OptionProps>(function Option(
  { entry, selected, onMouseEnter, onClick },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={selected}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
      className={[
        "flex w-full items-center px-3 py-1 text-left text-[0.82rem] leading-relaxed outline-none",
        "before:inline-block before:w-3.5 before:flex-none before:text-center before:text-[0.7rem]",
        selected
          ? "bg-secondary font-bold before:content-['▸'] after:ml-auto after:text-[0.78rem] after:content-['✓']"
          : "hover:bg-secondary",
      ].join(" ")}
    >
      {entry.label}
    </button>
  );
});
