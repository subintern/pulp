"use client";

import { useDesk, useKept } from "@/components/Desk";
import { LostNote, TurnedSheet } from "@/components/PageDeck";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Field, Icon, Note, Picks, Switch } from "@/components/ui";
import { baseName, fileId, type DocInfo } from "@/lib/files";
import { parseRanges } from "@/lib/pdf";
import { bytesOf, engine } from "@/lib/engine";

type Mode = "cut" | "pick" | "ranges" | "every";
const TINTS = ["yellow", "blue", "green", "rose"];

export function SplitTool() {
  return <Workspace slug="split">{({ file, info }) => (info ? <Split file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="split" /></Layout>)}</Workspace>;
}

const span = (pages: number[]) => (pages.length === 1 ? `${pages[0] + 1}` : `${pages[0] + 1}-${pages[pages.length - 1] + 1}`);

function Split({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const job = useJob();
  const total = info.pages;
  const [mode, setMode] = useKept<Mode>("split.mode", "cut");
  // kept with the file, so they are still there on the way back from the result
  const [cuts, setCuts] = useKept<Set<number>>(`split.cuts.${fileId(file)}`, new Set()); // cut after page index
  const [picked, setPicked] = useKept<Set<number>>(`split.picked.${fileId(file)}`, new Set());
  const [expr, setExpr] = useKept(`split.ranges.${fileId(file)}`, "");
  const [zip, setZip] = useKept("split.zip", true);

  const parts: number[][] = [[]];
  for (let i = 0; i < total; i++) {
    parts[parts.length - 1].push(i);
    if (cuts.has(i) && i < total - 1) parts.push([]);
  }
  const partOf = (page: number) => parts.findIndex((p) => p.includes(page));
  const { valid, errors } = parseRanges(expr, total);
  const ranges = valid.map(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i));
  const chosen = [...picked].sort((a, b) => a - b);

  const wanted: number[][] =
    mode === "cut" ? (parts.length > 1 ? parts : []) : mode === "pick" ? (chosen.length ? [chosen] : []) : mode === "ranges" ? (errors.length ? [] : ranges) : Array.from({ length: total }, (_, i) => [i]);

  const run = () =>
    job.start(async (ctx) => {
      ctx.progress("Splitting", 0);
      const base = baseName(file.name);
      const bytes = await bytesOf(file);
      const width = String(total).length;
      const named = wanted.map((pages, i) => ({
        pages,
        name: mode === "pick" ? `${base}-pages.pdf` : mode === "every" ? `${base}-page-${String(i + 1).padStart(width, "0")}.pdf` : `${base}-${mode === "cut" ? `part-${i + 1}-` : ""}pages-${span(pages)}.pdf`,
      }));
      const out = await engine("split", { bytes, parts: named }, ctx.signal, (d, t) => ctx.progress(`File ${d} of ${t}`, d / t));
      if (out.length === 1) {
        // one result: it becomes the open document, ready for the next step
        desk.commit(new File([out[0].bytes as BlobPart], file.name, { type: "application/pdf" }), {
          slug: "split",
          edit: "split",
          title: `${wanted[0].length} of ${total} pages kept`,
        });
        return;
      }
      if (zip) {
        const packed = await engine("zip", { files: out }, ctx.signal);
        desk.finish({ slug: "split", title: `Split into ${out.length} PDFs`, output: new File([packed as BlobPart], `${base}-split.zip`, { type: "application/zip" }) });
        return;
      }
      const { download, tick } = await import("@/lib/pdf");
      for (const f of out) {
        ctx.signal.throwIfAborted();
        download(f.bytes, f.name, "application/pdf");
        await tick(120);
      }
      ctx.signal.throwIfAborted();
      desk.toast(`Saved ${out.length} files`);
    });

  const flip = (set: Set<number>, put: (s: Set<number>) => void, i: number) => {
    const next = new Set(set);
    if (!next.delete(i)) next.add(i);
    put(next);
  };

  return (
    <Layout
      mode="flow"
      stage={
        <div className="grid-pages" data-few={total <= 6 || undefined}>
          {info.sizes.map((size, i) => {
            const part = mode === "cut" ? partOf(i) : mode === "ranges" ? ranges.findIndex((r) => r.includes(i)) : mode === "every" ? i : -1;
            const on = mode === "pick" && picked.has(i);
            const tint = part >= 0 && (mode !== "cut" || parts.length > 1) ? `var(--tint-${TINTS[part % 4]})` : undefined;
            const last = i === total - 1;
            const act = mode === "cut" ? () => !last && flip(cuts, setCuts, i) : mode === "pick" ? () => flip(picked, setPicked, i) : undefined;
            return (
              <div
                key={i}
                className="tile"
                role={act ? "button" : undefined}
                tabIndex={act && !(mode === "cut" && last) ? 0 : undefined}
                aria-pressed={mode === "pick" ? on : mode === "cut" ? cuts.has(i) : undefined}
                aria-label={mode === "cut" ? `Cut after page ${i + 1}` : `Page ${i + 1}`}
                data-on={on}
                onClick={act}
                onKeyDown={(e) => {
                  if (!act || (e.key !== " " && e.key !== "Enter")) return;
                  e.preventDefault();
                  act();
                }}
                style={{ cursor: act ? "pointer" : "default", ...(tint ? { background: `color-mix(in oklab, ${tint} 26%, var(--tint-ground))` } : {}) }}
              >
                <TurnedSheet file={file} page={i + 1} size={size} turn={0} />
                <div className="tile-foot">
                  <span className="text-muted-foreground">
                    {i + 1}
                    {mode === "cut" && parts.length > 1 && `, part ${part + 1}`}
                    {mode === "ranges" && part >= 0 && `, file ${part + 1}`}
                  </span>
                  {mode === "cut" && !last && (
                    <span className={`flex items-center gap-1.5 text-[13px] font-semibold ${cuts.has(i) ? "text-foreground" : "text-muted-foreground"}`}>
                      <Icon name="scissors" size={16} />
                      <span className="max-sm:hidden">{cuts.has(i) ? "Cut here" : "Cut"}</span>
                    </span>
                  )}
                  {on && <Icon name="check" size={18} className="text-accent" />}
                </div>
              </div>
            );
          })}
        </div>
      }
      act={
        <Act
          job={job}
          disabled={!wanted.length || (total === 1 && mode !== "every")}
          why={total === 1 ? "This PDF has one page." : mode === "cut" ? "Choose the page to cut after." : mode === "pick" ? "Choose the pages to keep." : "Type the pages first."}
          label={wanted.length > 1 ? `Split into ${wanted.length} PDFs` : mode === "pick" && chosen.length ? `Keep ${chosen.length} ${chosen.length === 1 ? "page" : "pages"}` : "Split"}
          onRun={run}
        />
      }
    >
      <PanelHead slug="split" />
      <Picks
        label="How to split"
        value={mode}
        options={[
          { value: "cut", title: "Cut between pages", hint: "Each part becomes a PDF" },
          { value: "pick", title: "Keep some pages", hint: "They go into one PDF" },
          { value: "ranges", title: "Type page numbers", hint: "One PDF for each range" },
          { value: "every", title: "Every page on its own", hint: `${total} PDFs` },
        ]}
        onChange={setMode}
      />
      {mode === "ranges" && (
        <Field label="Pages" hint={errors.length ? <span className="text-destructive">{errors.join(". ")}</span> : undefined}>
          {(id) => <input id={id} className="field" inputMode="text" autoComplete="off" placeholder={total > 3 ? `1-3, ${total}` : "1"} value={expr} onChange={(e) => setExpr(e.target.value)} />}
        </Field>
      )}
      {wanted.length > 1 && <Switch label="Save them as one ZIP" checked={zip} onChange={setZip} />}
      {mode === "cut" && cuts.size > 0 && (
        <button className="btn w-fit" onClick={() => setCuts(new Set())}>
          Remove the cuts
        </button>
      )}
      {mode === "ranges" && <Note>To keep several ranges in one PDF, use “Keep some pages”.</Note>}
      {wanted.length > 0 && <LostNote files={[file]} many={wanted.length > 1} />}
    </Layout>
  );
}
