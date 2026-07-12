"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf } from "@/lib/pdf";
import { OPS, type OpParams } from "@/lib/ops";

export interface OpField {
  key: string;
  label: string;
  type: "text" | "number" | "select";
  options?: { value: string | number; label: string }[];
  step?: number;
  min?: number;
  max?: number;
}

/**
 * A thin standalone page over a single op from the registry — the same
 * "one engine, many tiny UIs" shape the reference site uses. The Workflow
 * tool runs these exact ops; this just exposes one with editable params.
 */
export function OpTool({ opId, fields = [] }: { opId: string; fields?: OpField[] }) {
  const op = OPS[opId];
  const [file, setFile] = useState<File | null>(null);
  const [params, setParams] = useState<OpParams>({ ...op.defaults });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const loadFile = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setFile(f);
    setMsg("");
  };

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    try {
      const input = new Uint8Array(await file.arrayBuffer());
      const out = await op.run(input, params);
      download(out, `${opId}_${file.name}`, "application/pdf");
      setMsg(`${formatSize(file.size)} → ${formatSize(out.byteLength)} ✓`);
    } catch (e) {
      setMsg(`${op.label} failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label={file ? file.name : "drop a PDF"} onFiles={loadFile} />

      {fields.length > 0 && (
        <div className="space-y-4">
          {fields.map((f) => (
            <label key={f.key} className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">{f.label}</span>
              {f.type === "select" ? (
                <select
                  value={String(params[f.key] ?? "")}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      [f.key]: f.options?.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value,
                    }))
                  }
                  className="border border-border bg-card px-3 py-2 text-sm"
                >
                  {f.options?.map((o) => (
                    <option key={String(o.value)} value={String(o.value)}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={f.type}
                  value={String(params[f.key] ?? "")}
                  step={f.step}
                  min={f.min}
                  max={f.max}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      [f.key]: f.type === "number" ? Number(e.target.value) : e.target.value,
                    }))
                  }
                  className="border border-border bg-card px-3 py-2 text-sm"
                />
              )}
            </label>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={!file || busy}
          className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40"
        >
          {busy ? "working…" : op.label}
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
