"use client";

import { useRouter } from "next/navigation";
import { setHandoff } from "@/lib/handoff";

const TARGETS: [string, string][] = [
  ["compress", "compress"],
  ["organize", "organize"],
  ["split", "split"],
  ["merge", "merge"],
  ["watermark", "watermark"],
  ["page-numbers", "page numbers"],
  ["encrypt", "encrypt"],
];

/** "continue in →" chips shown after a tool produces a PDF. */
export function SendTo({ bytes, name, exclude }: { bytes: Uint8Array; name: string; exclude?: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">continue in →</span>
      {TARGETS.filter(([slug]) => slug !== exclude).map(([slug, label]) => (
        <button
          key={slug}
          onClick={() => {
            setHandoff(bytes, name);
            router.push(`/${slug}`);
          }}
          className="border border-border bg-card px-3 py-1 hover:border-accent hover:text-accent"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
