"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ToolMeta } from "@/lib/tools";

export function ToolGrid({ tools }: { tools: ToolMeta[] }) {
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // "/" focuses search from anywhere (unless already typing); Esc clears
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === "Escape" && el === inputRef.current) {
        setQ("");
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return tools;
    return tools.filter((t) => (t.name + " " + t.blurb + " " + t.slug).toLowerCase().includes(s));
  }, [q, tools]);

  return (
    <>
      <div className="mb-6 flex items-center gap-3">
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // Enter on a single match jumps straight to it
            if (e.key === "Enter" && filtered.length === 1) window.location.href = `/${filtered[0].slug}`;
          }}
          placeholder="search tools…  ( / )"
          className="w-full max-w-xs border border-border bg-card px-3 py-2 text-sm outline-none focus:border-accent"
          aria-label="search tools"
        />
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {filtered.length} / {tools.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">no tool matches “{q}”.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-border border border-border">
          {filtered.map((t) => (
            <Link key={t.slug} href={`/${t.slug}`} className="group bg-card p-5 hover:bg-secondary transition-colors">
              <div className="text-sm font-semibold mb-1">
                <span className="text-muted-foreground group-hover:text-accent transition-colors">./</span>
                {t.name}
              </div>
              <div className="text-xs text-muted-foreground">{t.blurb}</div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
