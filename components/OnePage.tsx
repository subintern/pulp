"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useDesk } from "./Desk";
import { Sheet } from "./Pages";
import { Icon } from "./ui";
import type { DocInfo } from "@/lib/files";

/** One big page with steps to the next, for tools you draw or type on. */
export function OnePage({ file, info, at, onAt, marks, children }: { file: File; info: DocInfo; at: number; onAt: (i: number) => void; marks?: (page: number) => boolean; children: (size: [number, number]) => ReactNode }) {
  const size = info.sizes[at];
  const { find } = useDesk();
  const hit = find?.hits[find.at]?.page;
  useEffect(() => {
    if (hit) onAt(hit - 1);
  }, [hit, find?.at, onAt]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (e.key === "ArrowRight" && at < info.pages - 1) onAt(at + 1);
      if (e.key === "ArrowLeft" && at > 0) onAt(at - 1);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [at, info.pages, onAt]);
  return (
    <div className="p-3 lg:p-6">
      {info.pages > 1 && (
        <div className="sticky top-0 z-10 mx-auto mb-3 flex w-fit items-center rounded-full border border-border bg-[var(--raised)] shadow-sm lg:top-1">
          <button className="icon-btn" aria-label="Previous page" disabled={at === 0} onClick={() => onAt(at - 1)}>
            <Icon name="chevron-left" />
          </button>
          <span className="min-w-[104px] text-center text-[14.5px] font-medium tabular-nums">
            Page {at + 1} of {info.pages}
            {marks?.(at) && <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-accent" aria-label="changed" />}
          </span>
          <button className="icon-btn" aria-label="Next page" disabled={at === info.pages - 1} onClick={() => onAt(at + 1)}>
            <Icon name="chevron-right" />
          </button>
        </div>
      )}
      <div className="mx-auto" style={{ maxWidth: 900 }}>
        <Sheet key={at} file={file} page={at + 1} size={size}>
          {children(size)}
        </Sheet>
      </div>
    </div>
  );
}
