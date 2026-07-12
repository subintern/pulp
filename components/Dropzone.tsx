"use client";

import { useEffect, useRef, useState } from "react";

export function Dropzone({
  accept,
  multiple = false,
  onFiles,
  label,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  label: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);

  // Paste (Cmd/Ctrl+V) a file or image. Multi-dropzone pages (e.g. compare)
  // stay unambiguous: paste only lands here if this is the page's only dropzone
  // or this dropzone is currently focused.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const zones = document.querySelectorAll("[data-dropzone]");
      const focused = root.contains(document.activeElement);
      if (zones.length > 1 && !focused) return;
      const active = document.activeElement;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && !root.contains(active)) return;
      const files = e.clipboardData?.files;
      if (files && files.length) {
        e.preventDefault();
        onFiles(Array.from(files));
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [onFiles]);

  return (
    <div
      ref={rootRef}
      data-dropzone
      tabIndex={0}
      role="button"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files?.length) onFiles(Array.from(e.dataTransfer.files));
      }}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={`cursor-pointer border border-dashed p-10 text-center transition-colors outline-none focus-visible:border-accent ${
        over ? "border-accent bg-secondary" : "border-border bg-card hover:border-accent"
      }`}
    >
      <p className="text-sm">{label}</p>
      <p className="text-xs text-muted-foreground mt-2">drop, click, or paste</p>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </div>
  );
}
