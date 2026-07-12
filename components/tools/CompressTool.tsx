"use client";

import { useRef, useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf } from "@/lib/pdf";
import { useSrcParam } from "@/lib/src-param";

// Presets + target-size ladder ported from the reference implementation.
const PRESETS = {
  light: { label: "light", hint: "~20–30% smaller · 300 DPI print quality", preset: "/printer", color: 300, gray: 300, jpeg: 80 },
  medium: { label: "medium", hint: "~40–50% smaller · 150 DPI email & sharing", preset: "/ebook", color: 150, gray: 150, jpeg: 60 },
  heavy: { label: "heavy", hint: "~60–70% smaller · 72 DPI smallest size", preset: "/screen", color: 72, gray: 72, jpeg: 40 },
} as const;

const TARGET_LADDER = [
  { preset: "/ebook", color: 150, gray: 150, jpeg: 60 },
  { preset: "/screen", color: 110, gray: 110, jpeg: 55 },
  { preset: "/screen", color: 90, gray: 90, jpeg: 45 },
  { preset: "/screen", color: 72, gray: 72, jpeg: 38 },
  { preset: "/screen", color: 60, gray: 60, jpeg: 30 },
  { preset: "/screen", color: 50, gray: 50, jpeg: 22 },
];

type PresetKey = keyof typeof PRESETS;

interface GsConfig {
  preset: string;
  color: number;
  gray: number;
  jpeg: number;
}

function gsConfig(c: GsConfig) {
  return {
    quality: c.preset,
    contentType: "auto",
    colorImageResolution: c.color,
    grayImageResolution: c.gray,
    monoImageResolution: 300,
    downsampling: "Bicubic",
    embedFonts: true,
    optimizeFonts: true,
    jpegQuality: c.jpeg,
  };
}

export function CompressTool() {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"level" | "target">("level");
  const [level, setLevel] = useState<PresetKey>("medium");
  const [targetMb, setTargetMb] = useState("2");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState("");
  const workerRef = useRef<Worker | null>(null);

  useSrcParam((f) => {
    if (isPdf(f)) {
      setFile(f);
      setMsg(`loaded — ${formatSize(f.size)}`);
    }
  });

  const runGs = (
    bytes: ArrayBuffer,
    config: ReturnType<typeof gsConfig>
  ): Promise<{ bytes: Uint8Array; size: number; wasFallback: boolean }> =>
    new Promise((resolve, reject) => {
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const worker = new Worker("/background-worker.js");
      workerRef.current = worker;
      const cleanup = () => {
        URL.revokeObjectURL(url);
        try {
          worker.terminate();
        } catch {}
        if (workerRef.current === worker) workerRef.current = null;
      };
      worker.onmessage = async (e) => {
        if (e.data?.type === "progress") {
          setProgress(`page ${e.data.page}${e.data.total ? ` / ${e.data.total}` : ""}`);
          return;
        }
        try {
          if (e.data.error) throw new Error(e.data.error);
          const buf = await (await fetch(e.data.pdfDataURL)).arrayBuffer();
          resolve({
            bytes: new Uint8Array(buf),
            size: buf.byteLength,
            wasFallback: e.data.wasFallback,
          });
        } catch (err) {
          reject(err);
        } finally {
          cleanup();
        }
      };
      worker.onerror = () => {
        cleanup();
        reject(new Error("compression worker failed"));
      };
      worker.postMessage({ data: { psDataURL: url, config }, target: "wasm" });
    });

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    try {
      const input = await file.arrayBuffer();
      let result: { bytes: Uint8Array; size: number; wasFallback: boolean };
      let reachedTarget = true;

      if (mode === "target") {
        const target = parseFloat(targetMb) * 1024 * 1024;
        let last = null;
        for (let i = 0; i < TARGET_LADDER.length; i++) {
          setProgress(`attempt ${i + 1}/${TARGET_LADDER.length}…`);
          last = await runGs(input, gsConfig(TARGET_LADDER[i]));
          if (last.size <= target) break;
        }
        result = last!;
        reachedTarget = result.size <= target;
      } else {
        const p = PRESETS[level];
        result = await runGs(input, gsConfig(p));
      }

      const noGain = result.wasFallback || result.size >= file.size;
      const name = noGain ? file.name : `compressed_${file.name}`;
      download(result.bytes, name, "application/pdf");
      const pct = file.size ? (((file.size - result.size) / file.size) * 100).toFixed(1) : "0";
      setMsg(
        noGain
          ? "already well-compressed — original returned unchanged"
          : `${formatSize(file.size)} → ${formatSize(result.size)} (${pct}% smaller${reachedTarget ? "" : ", target not reached"}) ✓`
      );
    } catch (e) {
      setMsg(`compress failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label="add a PDF to compress"
        onFiles={(fs) => {
          if (isPdf(fs[0])) {
            setFile(fs[0]);
            setMsg(`loaded — ${formatSize(fs[0].size)}`);
          }
        }}
      />
      {file && (
        <>
          <div className="flex gap-px bg-border border border-border text-xs">
            <button
              onClick={() => setMode("level")}
              className={`flex-1 px-4 py-2 ${mode === "level" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-secondary"}`}
            >
              quality level
            </button>
            <button
              onClick={() => setMode("target")}
              className={`flex-1 px-4 py-2 ${mode === "target" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-secondary"}`}
            >
              target size
            </button>
          </div>
          {mode === "level" ? (
            <div className="space-y-px bg-border border border-border">
              {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
                <button
                  key={k}
                  onClick={() => setLevel(k)}
                  className={`w-full text-left px-4 py-3 text-xs ${level === k ? "bg-secondary border-l-2 border-accent" : "bg-card hover:bg-secondary"}`}
                >
                  <span className="font-semibold">{PRESETS[k].label}</span>
                  <span className="text-muted-foreground ml-3">{PRESETS[k].hint}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted-foreground text-xs">target:</span>
              {["1", "2", "5"].map((v) => (
                <button
                  key={v}
                  onClick={() => setTargetMb(v)}
                  className={`px-4 py-1 border text-xs ${targetMb === v ? "border-accent text-accent" : "border-border hover:border-accent"}`}
                >
                  {v} MB
                </button>
              ))}
              <input
                value={targetMb}
                onChange={(e) => setTargetMb(e.target.value)}
                className="w-20 bg-card border border-border px-2 py-1 text-xs focus:border-accent outline-none"
              />
              <span className="text-xs text-muted-foreground">MB</span>
            </div>
          )}
          <button
            onClick={run}
            disabled={busy}
            className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
          >
            {busy ? `compressing… ${progress}` : "compress"}
          </button>
          <p className="text-xs text-muted-foreground">
            first run downloads a ~14 MB ghostscript wasm build (cached after).
          </p>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
