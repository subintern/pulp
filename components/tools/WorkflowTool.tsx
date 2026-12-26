"use client";

import { useEffect, useState } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { TileButton } from "@/components/PageDeck";
import { Pages } from "@/components/Pages";
import { losses } from "@/components/tools/CompressTool";
import { SignedNote } from "@/components/tools/EncryptTool";
import { staying } from "@/components/tools/InspectTool";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { OPS, type WorkflowStep } from "@/lib/ops";
import { PRESETS } from "@/lib/workflows";
import { bytesOf, runSteps } from "@/lib/engine";
import { explain, Say } from "@/lib/say";

const SAVED = "pulp_workflow_steps";

/** Plain names for the steps; the engine's own labels are shared with the CLI. */
const NAMES: Record<string, string> = {
  compress: "Make it smaller",
  stripMetadata: "Remove hidden info",
  watermark: "Stamp a watermark",
  pageNumbers: "Add page numbers",
  rotate: "Turn every page",
  flatten: "Lock form fields in place",
  headerFooter: "Add a footer",
  crop: "Trim the margins",
  resizeA4: "Fit every page to A4",
};
/** Settings a step starts with here, where the engine's own differ from the tool alone. */
const START: Record<string, WorkflowStep["params"]> = { crop: { top: 28, right: 28, bottom: 28, left: 28 }, watermark: { opacity: 0.3 } };
const PRESET_NAMES: Record<string, string> = { "email-ready": "Ready to email", confidential: "Confidential", archive: "Archive", draft: "Draft for review", "standardize-a4": "All A4" };

function detail(s: WorkflowStep): string {
  const p = { ...OPS[s.opId].defaults, ...s.params };
  if (s.opId === "compress") return { light: "best quality", medium: "balanced", heavy: "smallest file" }[String(p.level)] ?? "";
  if (s.opId === "watermark") return String(p.text);
  if (s.opId === "rotate") return "to the right";
  if (s.opId === "headerFooter") return "page number";
  if (s.opId === "crop") return "1 cm hidden on every side";
  return "";
}

export function WorkflowTool() {
  return <Workspace slug="workflow">{({ file }) => <Workflow file={file} />}</Workspace>;
}

function Workflow({ file }: { file: File }) {
  const desk = useDesk();
  const job = useJob();
  const [steps, setSteps] = useKept<WorkflowStep[]>("workflow", PRESETS[0].steps);
  const [at, setAt] = useState(-1);
  const has = (id: string) => steps.some((s) => s.opId === id);

  const [lost, setLost] = useState("");
  useEffect(() => {
    let gone = false;
    void losses(file).then((l) => !gone && setLost(l));
    return () => {
      gone = true;
    };
  }, [file]);

  // the visitor's own list, saved in this browser
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null") as WorkflowStep[] | null;
      if (Array.isArray(saved) && saved.length && saved.every((s) => OPS[s.opId])) setSteps(saved);
    } catch {
      // Storage may be blocked. Keep the preset.
    }
  }, [setSteps]);

  const change = (next: WorkflowStep[]) => {
    setSteps(next);
    try { localStorage.setItem(SAVED, JSON.stringify(next)); } catch { /* keep the steps in memory */ }
  };
  const startFrom = (next: WorkflowStep[]) => {
    const same = (a: WorkflowStep[]) => JSON.stringify(a) === JSON.stringify(steps);
    change(next);
    if (steps.length && !PRESETS.some((p) => same(p.steps))) desk.toast("Your own steps were replaced", { label: "Undo", run: () => change(steps) });
  };
  const move = (i: number, d: number) => {
    const next = [...steps];
    next.splice(i + d, 0, ...next.splice(i, 1));
    change(next);
  };
  const run = () =>
    job
      .start(async (ctx) => {
        let now = 0;
        let idle = 0;
        const input = await bytesOf(file);
        const bytes = await runSteps(input, steps, ctx, (i) => setAt((now = i)), () => idle++).catch((e) => {
          throw steps.length > 1 ? new Say(`Step ${now + 1}, “${NAMES[steps[now].opId]}”, did not work, so the PDF stays as it was. ${explain(e)}`) : e;
        });
        if (idle === steps.length) throw new Say("This PDF is already packed tighter than that, so it stays as it was.");
        const count = steps.length - idle;
        const out = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
        const lose = steps.filter((s) => s.opId === "compress").length > idle && (await losses(file));
        const left = has("stripMetadata") && (await staying(out));
        ctx.signal.throwIfAborted();
        desk.commit(out, {
          slug: "workflow",
          edit: "workflow",
          title: `${count} ${count === 1 ? "step" : "steps"} done`,
          sizes: [file.size, bytes.length],
          note: [idle && `“${NAMES.compress}” changed nothing: the PDF was already packed tighter than that.`, lose, left && `Still in the PDF: ${left}.`].filter(Boolean).join(" ") || undefined,
        });
      })
      .finally(() => setAt(-1));

  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={steps.length > 1 ? `Run ${steps.length} steps` : "Run"} disabled={!steps.length} why="Add a step first." onRun={run} />}>
      <PanelHead slug="workflow" />
      <div>
        <div className="label">Start from</div>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.id} className="btn" onClick={() => startFrom(p.steps)} disabled={job.running}>
              {PRESET_NAMES[p.id]}
            </button>
          ))}
        </div>
      </div>
      <ol className="grid gap-2">
        {steps.map((s, i) => (
          <li key={i} className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-border py-1 pl-4 pr-1" style={at === i ? { background: "color-mix(in oklab, var(--tint-yellow) 35%, transparent)" } : undefined}>
            <span className="w-4 text-[14px] tabular-nums text-muted-foreground">{at > i ? <Icon name="check" size={17} /> : i + 1}</span>
            <span className="min-w-0 flex-1 text-[15px] font-medium leading-tight">
              {NAMES[s.opId]}
              {detail(s) && <small className="block text-[13px] font-normal text-muted-foreground">{detail(s)}</small>}
            </span>
            {!job.running && (
              <span className="flex">
                <TileButton icon="arrow-up" label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                <TileButton icon="arrow-down" label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)} />
                <TileButton icon="x" label={`Remove step ${i + 1}`} onClick={() => change(steps.filter((_, j) => j !== i))} />
              </span>
            )}
          </li>
        ))}
      </ol>
      {has("compress") && lost ? <Note>{lost}</Note> : <SignedNote file={file} />}
      {!job.running && (
        <div>
          <div className="label">Add a step</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1">
            {Object.keys(OPS).map((id) => (
              <button key={id} className="row" style={{ paddingLeft: 12 }} onClick={() => change([...steps, { opId: id, params: START[id] }])}>
                <Icon name="plus" size={17} className="text-muted-foreground" />
                {NAMES[id]}
              </button>
            ))}
          </div>
        </div>
      )}
    </Layout>
  );
}
