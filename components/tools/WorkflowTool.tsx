"use client";

import { useEffect, useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf } from "@/lib/pdf";
import { OPS, runWorkflow, type WorkflowStep } from "@/lib/ops";
import { PRESETS } from "@/lib/workflows";

type StepStatus = "idle" | "running" | "done";
const SAVE_KEY = "pulp_workflow_steps";

export function WorkflowTool() {
  const [file, setFile] = useState<File | null>(null);
  const [steps, setSteps] = useState<WorkflowStep[]>(PRESETS[0].steps);
  const [statuses, setStatuses] = useState<StepStatus[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // restore a previously-saved custom pipeline
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as WorkflowStep[];
        if (Array.isArray(parsed) && parsed.every((s) => OPS[s.opId])) setSteps(parsed);
      }
    } catch {}
  }, []);

  const loadFile = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setFile(f);
    setMsg("");
  };

  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (p) {
      setSteps(p.steps.map((s) => ({ ...s })));
      setStatuses([]);
      setMsg("");
    }
  };

  const addStep = (opId: string) => setSteps((s) => [...s, { opId }]);
  const removeStep = (i: number) => setSteps((s) => s.filter((_, idx) => idx !== i));
  const move = (i: number, dir: -1 | 1) =>
    setSteps((s) => {
      const j = i + dir;
      if (j < 0 || j >= s.length) return s;
      const next = [...s];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const savePipeline = () => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(steps));
      setMsg("pipeline saved to this browser");
    } catch {
      setMsg("couldn't save pipeline");
    }
  };

  const run = async () => {
    if (!file || !steps.length) return;
    setBusy(true);
    setMsg("");
    setStatuses(steps.map(() => "idle"));
    try {
      const input = new Uint8Array(await file.arrayBuffer());
      const out = await runWorkflow(input, steps, {
        onStepStart: (i) =>
          setStatuses((st) => st.map((v, idx) => (idx === i ? "running" : v))),
        onStepDone: (i) => setStatuses((st) => st.map((v, idx) => (idx === i ? "done" : v))),
      });
      download(out, `workflow_${file.name}`, "application/pdf");
      setMsg(
        `${steps.length} steps · ${formatSize(file.size)} → ${formatSize(out.byteLength)} ✓`
      );
    } catch (e) {
      setMsg(`workflow failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <Dropzone accept="application/pdf" label={file ? file.name : "a single PDF to run through the pipeline"} onFiles={loadFile} />

      {/* presets */}
      <div>
        <p className="text-xs text-muted-foreground mb-2">presets</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => applyPreset(p.id)}
              title={p.blurb}
              className="border border-border bg-card px-3 py-1.5 text-xs hover:border-accent transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* current pipeline */}
      <div>
        <p className="text-xs text-muted-foreground mb-2">pipeline ({steps.length} steps)</p>
        <div className="space-y-1.5">
          {steps.map((s, i) => {
            const op = OPS[s.opId];
            const status = statuses[i] ?? "idle";
            return (
              <div
                key={i}
                className="flex items-center gap-3 border border-border bg-card px-3 py-2 text-sm"
              >
                <span
                  className={
                    status === "done"
                      ? "text-green-500"
                      : status === "running"
                        ? "text-accent animate-pulse"
                        : "text-muted-foreground"
                  }
                >
                  {status === "done" ? "✓" : status === "running" ? "▶" : "■"}
                </span>
                <span className="flex-1">
                  {op?.label ?? s.opId}
                  {op ? <span className="text-muted-foreground text-xs"> — {op.desc}</span> : null}
                </span>
                <button onClick={() => move(i, -1)} disabled={i === 0} className="text-xs text-muted-foreground hover:text-accent disabled:opacity-30">↑</button>
                <button onClick={() => move(i, 1)} disabled={i === steps.length - 1} className="text-xs text-muted-foreground hover:text-accent disabled:opacity-30">↓</button>
                <button onClick={() => removeStep(i)} className="text-xs text-muted-foreground hover:text-red-500">✕</button>
              </div>
            );
          })}
          {!steps.length && <p className="text-xs text-muted-foreground">add a step below to start.</p>}
        </div>
      </div>

      {/* add steps */}
      <div>
        <p className="text-xs text-muted-foreground mb-2">add a step</p>
        <div className="flex flex-wrap gap-2">
          {Object.values(OPS).map((op) => (
            <button
              key={op.id}
              onClick={() => addStep(op.id)}
              title={op.desc}
              className="border border-dashed border-border px-3 py-1.5 text-xs hover:border-accent transition-colors"
            >
              + {op.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={!file || !steps.length || busy}
          className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40"
        >
          {busy ? "running…" : "run pipeline"}
        </button>
        <button onClick={savePipeline} className="border border-border px-4 py-2 text-sm hover:border-accent transition-colors">
          save pipeline
        </button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
