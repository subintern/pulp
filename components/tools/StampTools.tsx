"use client";

// The tools that put the same thing on every page. Each shows the result on the
// pages before anything is applied.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { TurnedSheet } from "@/components/PageDeck";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Movable } from "@/components/Movable";
import { SignedNote } from "@/components/tools/EncryptTool";
import { Field, Note, Segment, Slider, Switch } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { atFoot, numberText, today, type OpParams, type Spot } from "@/lib/ops";
import { bytesOf, engine } from "@/lib/engine";

/**
 * One change to every page. Once the visitor has set something here, it is also applied when
 * they leave the tool or press Save; only looking at the tool changes nothing.
 */
function useOp(slug: string, file: File, opId: string, params: OpParams, title: string, { ready = true, note }: { ready?: boolean; note?: string } = {}) {
  const desk = useDesk();
  const job = useJob();
  const run = async (): Promise<File | false> => {
    let made = false as File | false;
    await job.start(async (ctx) => {
      const bytes = await engine("op", { bytes: await bytesOf(file), opId, params }, ctx.signal);
      const next = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      desk.commit(next, { slug, edit: slug, title, note });
      made = next;
    });
    return made;
  };
  const { pending } = desk;
  const runRef = useRef(run);
  runRef.current = run;
  const now = JSON.stringify(params);
  const first = useRef(now);
  const waits = ready && now !== first.current;
  useEffect(() => {
    pending.current = waits ? () => runRef.current() : null;
  }, [waits, pending]);
  useEffect(() => () => void (pending.current = null), [pending]);
  return { job, run };
}

/** Text at a size in points, on a page `width` points wide. */
function Print({ size, width, className, style, children }: { size: number; width: number; className: string; style?: React.CSSProperties; children: ReactNode }) {
  return (
    <span className={`pointer-events-none absolute whitespace-pre ${className}`} style={{ fontFamily: "Helvetica, Arial, sans-serif", fontSize: `${(size / width) * 100}cqw`, lineHeight: 1, color: "#595959", ...style }}>
      {children}
    </span>
  );
}

/** Says that the thing on the page can be dragged, and offers the way back. */
function Placed({ at, what, onReset }: { at: Spot | null; what: string; onReset: () => void }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <Note>Drag {what} on the page to move it.</Note>
      <button className="btn btn-tight" disabled={!at} onClick={onReset}>
        Reset
      </button>
    </div>
  );
}

const footStyle = (size: number, height: number) => ({ bottom: `${((24 - size * 0.2) / height) * 100}%` });

// --- turn every page ---

export function RotateTool() {
  return <Workspace slug="rotate">{(r) => <Rotate {...r} />}</Workspace>;
}

function Rotate({ file, info }: Ready) {
  const [turn, setTurn] = useKept("rotate", 90);
  const { job, run } = useOp("rotate", file, "rotate", { degrees: turn }, "Every page turned");
  return (
    <Layout
      mode="flow"
      stage={
        info ? (
          <div className="grid-pages" data-few={info.pages <= 6 || undefined}>
            {info.sizes.map((size, i) => (
              <div key={i} className="tile">
                <TurnedSheet file={file} page={i + 1} size={size} turn={turn === 270 ? -90 : turn} />
                <div className="tile-foot justify-center text-muted-foreground">{i + 1}</div>
              </div>
            ))}
          </div>
        ) : (
          <Pages file={file} />
        )
      }
      act={<Act job={job} label="Turn every page" onRun={run} />}
    >
      <PanelHead slug="rotate" />
      <SignedNote file={file} />
      <Segment
        label="Direction"
        showLabel={false}
        value={turn}
        options={[
          { value: 270, label: "Left" },
          { value: 90, label: "Right" },
          { value: 180, label: "Upside down" },
        ]}
        onChange={setTurn}
      />
    </Layout>
  );
}

// --- page numbers ---

const FORMATS = ["n", "n / total", "Page n of total"];

export function PageNumbersTool() {
  return <Workspace slug="page-numbers">{(r) => <PageNumbers {...r} />}</Workspace>;
}

function PageNumbers({ file }: Ready) {
  const [format, setFormat] = useKept("numbers.format", "n / total");
  const [size, setSize] = useKept("numbers.size", 10);
  const [at, setAt] = useKept<Spot | null>("numbers.at", null);
  const ready = numberText(format, 1, 9) !== numberText(format, 2, 9);
  const { job, run } = useOp("page-numbers", file, "pageNumbers", { format, size, at }, "Pages numbered", { ready });
  return (
    <Layout
      stage={
        <Pages
          file={file}
          over={(page, [w, h], total) => (
            <Movable at={at ?? atFoot(size, h)} onMove={({ x, y }) => setAt({ x, y })} label="Page number">
              <Print size={size} width={w} className="!static block">
                {numberText(format, page, total)}
              </Print>
            </Movable>
          )}
        />
      }
      act={<Act job={job} label="Add page numbers" disabled={!ready} why="Keep an “n” in the text: it becomes the page number." onRun={run} />}
    >
      <PanelHead slug="page-numbers" />
      <SignedNote file={file} />
      <Placed at={at} what="the number" onReset={() => setAt(null)} />
      <Segment label="Looks like" value={format} options={FORMATS.map((f) => ({ value: f, label: numberText(f, 3, 12) }))} onChange={setFormat} />
      <Field label="Or write your own" hint="n is the page, total is the last page.">
        {(id) => <input id={id} className="field" value={format} onChange={(e) => setFormat(e.target.value)} />}
      </Field>
      <Slider label="Size" min={6} max={24} value={size} show={(v) => `${v} pt`} onChange={setSize} />
    </Layout>
  );
}

// --- header and footer ---

export function HeaderFooterTool() {
  return <Workspace slug="header-footer">{(r) => <HeaderFooter {...r} />}</Workspace>;
}

function HeaderFooter({ file }: Ready) {
  const [header, setHeader] = useKept("hf.header", "");
  const [footer, setFooter] = useKept("hf.footer", "{page} / {total}");
  const [size, setSize] = useKept("hf.size", 10);
  const [at, setAt] = useState<"header" | "footer">("footer");
  const [top, foot] = [header.trim(), footer.trim()];
  const { job, run } = useOp("header-footer", file, "headerFooter", { header, footer, size }, top && foot ? "Header and footer added" : top ? "Header added" : "Footer added", { ready: !!(top || foot) });
  const date = today();
  const fill = (t: string, page: number, total: number) => t.replace(/\{total\}/g, String(total)).replace(/\{page\}/g, String(page)).replace(/\{date\}/g, date);
  const insert = (token: string) => (at === "header" ? setHeader : setFooter)((t) => (t && !t.endsWith(" ") ? `${t} ${token}` : t + token));
  return (
    <Layout
      stage={
        <Pages
          file={file}
          over={(page, [w, h], total) => (
            <>
              <Print size={size} width={w} className="inset-x-0 text-center" style={{ top: `${(24 / h) * 100}%` }}>
                {fill(header, page, total)}
              </Print>
              <Print size={size} width={w} className="inset-x-0 text-center" style={footStyle(size, h)}>
                {fill(footer, page, total)}
              </Print>
            </>
          )}
        />
      }
      act={<Act job={job} label="Add to every page" disabled={!top && !foot} why="Type a header or a footer." onRun={run} />}
    >
      <PanelHead slug="header-footer" />
      <SignedNote file={file} />
      <Field label="Header">{(id) => <input id={id} className="field" value={header} placeholder="Nothing" onFocus={() => setAt("header")} onChange={(e) => setHeader(e.target.value)} />}</Field>
      <Field label="Footer">{(id) => <input id={id} className="field" value={footer} placeholder="Nothing" onFocus={() => setAt("footer")} onChange={(e) => setFooter(e.target.value)} />}</Field>
      <div>
        <div className="label">Insert</div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => insert("{page}")}>Page</button>
          <button className="btn" onClick={() => insert("{total}")}>Last page</button>
          <button className="btn" onClick={() => insert("{date}")}>Today</button>
        </div>
      </div>
      <Slider label="Size" min={6} max={24} value={size} show={(v) => `${v} pt`} onChange={setSize} />
    </Layout>
  );
}

// --- watermark ---

export function WatermarkTool() {
  return <Workspace slug="watermark">{(r) => <Watermark {...r} />}</Workspace>;
}

function Watermark({ file }: Ready) {
  const [text, setText] = useKept("wm.text", "CONFIDENTIAL");
  const [opacity, setOpacity] = useKept("wm.opacity", 0.3);
  const [size, setSize] = useKept("wm.size", 60);
  const [at, setAt] = useKept<Spot | null>("wm.at", null);
  const { job, run } = useOp("watermark", file, "watermark", { text, opacity, size, at }, "Watermark stamped", { ready: !!text.trim() });
  return (
    <Layout
      stage={
        <Pages
          file={file}
          over={(_, [w]) => (
            <Movable at={at ?? { x: 0.5, y: 0.5 }} onMove={({ x, y }) => setAt({ x, y })} label="Watermark" style={{ rotate: "-45deg" }}>
              <Print size={size} width={w} className="!static block font-bold" style={{ color: "#808080", opacity }}>
                {text}
              </Print>
            </Movable>
          )}
        />
      }
      act={<Act job={job} label="Stamp every page" disabled={!text.trim()} why="Type the text to stamp." onRun={run} />}
    >
      <PanelHead slug="watermark" />
      <SignedNote file={file} />
      <Placed at={at} what="the text" onReset={() => setAt(null)} />
      <Field label="Text">{(id) => <input id={id} className="field" value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      <div className="flex flex-wrap gap-2">
        {["CONFIDENTIAL", "DRAFT", "COPY"].map((w) => (
          <button key={w} className="btn" onClick={() => setText(w)}>
            {w}
          </button>
        ))}
      </div>
      <Slider label="Strength" min={0.05} max={1} step={0.05} value={opacity} show={(v) => `${Math.round(v * 100)}%`} onChange={setOpacity} />
      <Slider label="Size" min={8} max={200} value={size} show={(v) => `${v} pt`} onChange={setSize} />
    </Layout>
  );
}

// --- crop ---

type Edge = "top" | "right" | "bottom" | "left";
const EDGES: Edge[] = ["top", "right", "bottom", "left"];
const mm = (pt: number) => `${Math.round(pt * 0.3528)} mm`;

export function CropTool() {
  return <Workspace slug="crop">{({ file, info }) => (info ? <Crop file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="crop" /></Layout>)}</Workspace>;
}

const HIDDEN = "What you trim is hidden, not removed: others can bring it back.";

function Crop({ file, info }: { file: File; info: DocInfo }) {
  const [set, setTrim] = useKept<Record<Edge, number>>("crop.trim", { top: 0, right: 0, bottom: 0, left: 0 });
  const [each, setEach] = useKept("crop.each", false);
  const max = Math.floor(Math.min(...info.sizes.map(([w, h]) => Math.min(w, h))) * 0.4);
  // settings kept from a larger file stop where the sliders do
  const trim: Record<Edge, number> = { top: Math.min(set.top, max), right: Math.min(set.right, max), bottom: Math.min(set.bottom, max), left: Math.min(set.left, max) };
  const any = EDGES.some((e) => trim[e] > 0);
  const { job, run } = useOp("crop", file, "crop", trim, "Margins trimmed", { ready: any, note: HIDDEN });
  return (
    <Layout
      stage={
        <Pages
          file={file}
          over={(_, [w, h]) => (
            <div
              className="pointer-events-none absolute"
              style={{
                top: `${(trim.top / h) * 100}%`,
                bottom: `${(trim.bottom / h) * 100}%`,
                left: `${(trim.left / w) * 100}%`,
                right: `${(trim.right / w) * 100}%`,
                boxShadow: any ? "0 0 0 9999px rgb(30 25 20 / 0.45)" : undefined,
                outline: any ? "2px solid hsl(var(--accent))" : undefined,
              }}
            />
          )}
        />
      }
      act={<Act job={job} label="Trim every page" disabled={!any} onRun={run} />}
    >
      <PanelHead slug="crop" />
      <SignedNote file={file} />
      {each ? (
        EDGES.map((e) => <Slider key={e} label={e[0].toUpperCase() + e.slice(1)} min={0} max={max} value={trim[e]} show={mm} onChange={(v) => setTrim((t) => ({ ...t, [e]: v }))} />)
      ) : (
        <Slider label="All sides" min={0} max={max} value={trim.top} show={mm} onChange={(v) => setTrim({ top: v, right: v, bottom: v, left: v })} />
      )}
      <Switch label="Set each side" checked={each} onChange={setEach} />
      <Note>{HIDDEN}</Note>
    </Layout>
  );
}
