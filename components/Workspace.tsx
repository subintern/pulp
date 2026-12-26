"use client";

import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Bot from "./Bot";
import { isMarked, useDesk, useInfo, saveName, type Done } from "./Desk";
import { Drop } from "./Drop";
import { Finder, ToolRow } from "./Finder";
import { Empty, Pages } from "./Pages";
import { StageTools } from "./Reader";
import { Icon, Note, Segment } from "./ui";
import { download, formatSize } from "@/lib/pdf";
import { fileId, kindOf, KIND_NAME, suggest, type DocInfo } from "@/lib/files";
import { tool, type Kind } from "@/lib/tools";
import type { JobContext } from "@/lib/engine";
import { explain } from "@/lib/say";

// --- running something ----------------------------------------------------------

export interface Job {
  running: boolean;
  label: string;
  /** 0..1, or undefined when the length is unknown */
  done?: number;
  error: string;
  start: (work: (ctx: JobContext) => Promise<void>) => Promise<void>;
  cancel: () => void;
}

export function useJob(): Job {
  const { setBusy } = useDesk();
  const [state, setState] = useState<{ running: boolean; label: string; done?: number; error: string }>({ running: false, label: "", error: "" });
  const stop = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      if (stop.current) {
        stop.current.abort();
        stop.current = null;
        setBusy(false);
      }
    },
    [setBusy]
  );

  const start = useCallback(
    async (work: (ctx: JobContext) => Promise<void>) => {
      stop.current?.abort();
      const ctl = new AbortController();
      stop.current = ctl;
      setBusy(true);
      setState({ running: true, label: "Working", error: "" });
      let error = "";
      try {
        await work({
          signal: ctl.signal,
          progress: (label, done) => {
            if (!ctl.signal.aborted) setState({ running: true, label, done, error: "" });
          },
        });
      } catch (e) {
        if (!ctl.signal.aborted) error = explain(e);
      }
      if (stop.current !== ctl) return;
      stop.current = null;
      setBusy(false);
      setState({ running: false, label: "", error });
    },
    [setBusy]
  );
  const cancel = useCallback(() => {
    stop.current?.abort();
    stop.current = null;
    setBusy(false);
    setState({ running: false, label: "", error: "" });
  }, [setBusy]);

  return { ...state, start, cancel };
}

/** The one main button. While it works it turns into progress with a way out. */
export function Act({ job, label, onRun, disabled, why, extra }: { job: Job; label: string; onRun: () => void; disabled?: boolean; why?: string; extra?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(job.running);
  useEffect(() => {
    if (was.current === job.running) return;
    was.current = job.running;
    // The pressed button is gone: what stands in its place takes the focus. While it works that is
    // not Cancel itself, where a second Enter would stop the work.
    if (document.activeElement === document.body) box.current!.querySelector<HTMLElement>(job.running ? ".job" : "[data-main]")?.focus({ preventScroll: true });
  }, [job.running]);
  return (
    <div ref={box} className="act">
      {job.error && (
        <p role="alert" className="mb-3 flex gap-2.5 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-[14.5px] leading-snug">
          <Icon name="triangle-alert" size={19} className="mt-px shrink-0 text-destructive" />
          {job.error}
        </p>
      )}
      {job.running ? (
        <div className="job" role="group" aria-label="Working" tabIndex={-1}>
          <div
            className="job-fill"
            role="progressbar"
            aria-label={job.label}
            aria-valuenow={job.done === undefined ? undefined : Math.round(job.done * 100)}
            data-unknown={job.done === undefined ? "" : undefined}
            style={job.done === undefined ? undefined : { transform: `scaleX(${job.done})` }}
          />
          <span>
            {job.label}
            {job.done !== undefined && !/ of \d/.test(job.label) && `, ${Math.round(job.done * 100)}%`}
          </span>
          <button onClick={job.cancel}>Cancel</button>
        </div>
      ) : (
        <>
          {extra}
          {disabled && why && <p className="mb-2 text-center text-[13.5px] text-muted-foreground">{why}</p>}
          <button className="btn-primary" data-main onClick={onRun} disabled={disabled}>
            {label}
          </button>
        </>
      )}
    </div>
  );
}

// --- layout ----------------------------------------------------------------------

/**
 * Document on the left, one panel on the right. `strip`: the pages are there to
 * look at (a swipeable row on phones). `flow`: the pages are what you work on.
 * `reading` adds find and the dark view.
 */
export function Layout({ stage, mode = "strip", reading = mode === "strip", children, act }: { stage: ReactNode; mode?: "strip" | "flow"; reading?: boolean; children: ReactNode; act?: ReactNode }) {
  const { night } = useDesk();
  const panel = useRef<HTMLElement>(null);
  return (
    <main className="desk-main" data-mode={mode}>
      <div className="stage-frame">
        {/* the pages can hold hundreds of Tab stops; shows only while it has the focus */}
        <div className="pointer-events-none absolute left-3 top-3 z-20">
          <button className="btn opacity-0 focus:pointer-events-auto focus:opacity-100" onClick={() => panel.current?.querySelector("h1")?.focus()}>
            Skip the pages
          </button>
        </div>
        <div className="stage" role="region" aria-label="Document" tabIndex={0} data-night={night || undefined}>
          {stage}
        </div>
        {reading && <StageTools />}
      </div>
      <section ref={panel} className="panel">
        <div className="panel-body">{children}</div>
        {act}
      </section>
    </main>
  );
}

/**
 * The heading of the panel. When a step took away what had the focus, the heading takes it: the
 * keyboard goes on from here, and a screen reader says where things stand.
 */
function Title({ children, result, about }: { children?: string; result?: boolean; about?: string }) {
  const { file } = useDesk();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (result || (file && document.activeElement === document.body)) ref.current!.focus({ preventScroll: true });
  }, [children, file, result]);
  return (
    <h1 ref={ref} tabIndex={-1} aria-live="polite" aria-describedby={about} className="font-display text-[23px] font-bold leading-tight tracking-[-0.015em] outline-none">
      {children}
    </h1>
  );
}

export function PanelHead({ slug, title }: { slug?: string; title?: string }) {
  const { go } = useDesk();
  return (
    <div className="-mb-1 flex items-center gap-1">
      {slug && (
        <button className="icon-btn -ml-2.5 shrink-0" aria-label="Back to all next steps" onClick={() => void go("")}>
          <Icon name="arrow-left" />
        </button>
      )}
      <Title>{title ?? (slug && tool(slug).name)}</Title>
    </div>
  );
}

export interface Ready {
  file: File;
  /** null while the PDF is being read, and always null for other files */
  info: DocInfo | null;
}

/**
 * Everything around a tool: asks for a file when there is none, explains when
 * the open file does not fit, and shows the result when the tool is finished.
 */
export function Workspace({ slug, children }: { slug: string; children: (r: Ready) => ReactNode }) {
  const desk = useDesk();
  const { file, done, arrival } = desk;
  const t = tool(slug);
  const info = useInfo(file);

  if (!file || arrival) return <ToolFront slug={slug} />;
  // before the result, too: the browser's way forward leads back to one that was made without the marks
  const marked = slug === "redact" ? undefined : (t.many ? desk.files : [file]).find(isMarked);
  if (marked) return <Marked slug={slug} file={marked} />;
  if (done && done.slug === slug) return <Result key={done.title + file.size} done={done} />;
  const kind = kindOf(file);
  if (!t.accepts.includes(kind)) return <Mismatch slug={slug} kind={kind} />;
  if (kind === "pdf" && info && (info.locked ? !NEEDS_NO_PASSWORD.has(slug) : info.restricted && !t.opensLocked)) return <Locked slug={slug} info={info} />;
  if (kind === "pdf" && info?.broken && slug !== "repair" && !t.accepts.includes("other")) {
    return (
      <Layout stage={<Pages file={file} />}>
        <PanelHead slug={slug} />
        <Note>The file is damaged, so there are no pages to work on. Rebuilding it often helps.</Note>
        <ToolRow card tool={tool("repair")} />
      </Layout>
    );
  }
  return <Fragment key={t.many ? slug : fileId(file)}>{children({ file, info })}</Fragment>;
}

/** Tools that use a locked PDF without reading its pages. */
const NEEDS_NO_PASSWORD = new Set(["unlock", "share", "repair", "fingerprint"]);

/** Tools that have something to show before there is a file. */
export const OPENS_EMPTY = new Set(["create", "share"]);

/** The frame for those: a result when there is one, otherwise the tool itself. */
export function OpenWorkspace({ slug, children }: { slug: string; children: (file: File | null) => ReactNode }) {
  const { file, done } = useDesk();
  if (done?.slug === slug) return <Result done={done} />;
  if (slug === "share" && file && isMarked(file)) return <Marked slug={slug} file={file} />;
  return <Fragment key={slug === "share" && file ? fileId(file) : slug}>{children(file)}</Fragment>;
}

/** Marked places are not black in the file yet, so no other tool works on it. */
function Marked({ slug, file }: { slug: string; file: File }) {
  const desk = useDesk();
  const show = async () => {
    await desk.setActive(desk.files.indexOf(file));
    await desk.go("redact");
  };
  return (
    <Layout
      stage={<Pages file={file} />}
      act={
        <div className="act">
          <button className="btn-primary" onClick={() => void show()}>
            Show the marks
          </button>
        </div>
      }
    >
      <PanelHead slug={slug} />
      <Note>Places in {file.name} are marked, but not black yet. Black them out or take the marks off, then carry on here.</Note>
    </Layout>
  );
}

const WANTS: Record<string, string> = { pdf: "a PDF", image: "a photo", word: "a Word file", excel: "an Excel file", csv: "a CSV file", other: "any file" };

function ToolFront({ slug }: { slug: string }) {
  const t = tool(slug);
  const want = t.accepts.includes("other") ? "other" : t.accepts[0];
  const many = t.many && want !== "other";
  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <Drop title={t.name} button={many ? (want === "pdf" ? "Choose PDFs" : "Choose photos") : `Choose ${WANTS[want]}`}>
        <p className="max-w-[46ch] text-[17px] leading-relaxed text-muted-foreground">{t.about}</p>
      </Drop>
      <Facts />
      <div className="mt-9">
        <Finder wide />
      </div>
    </main>
  );
}

export function Facts() {
  return <p className="mt-4 text-center text-[14px] text-muted-foreground">Files stay on this device. Free, no account.</p>;
}

function Mismatch({ slug, kind }: { slug: string; kind: Kind }) {
  const desk = useDesk();
  const t = tool(slug);
  const turn = { image: "images-to-pdf", word: "word-to-pdf", excel: "excel-to-pdf", csv: "csv-to-pdf" }[kind as string];
  const wantsPdf = t.accepts[0] === "pdf";
  return (
    <Layout
      stage={kind === "pdf" || kind === "image" ? <Pages file={desk.file!} /> : <FileCard file={desk.file!} />}
      act={
        <div className="act">
          <button className="btn-primary" onClick={desk.pick}>
            Choose {WANTS[t.accepts[0]]}
          </button>
        </div>
      }
    >
      <PanelHead slug={slug} />
      <Note>
        This tool opens {WANTS[t.accepts[0]].replace(/^an? /, "")}s. You have {kind === "excel" ? "an" : "a"} {KIND_NAME[kind]} open.
      </Note>
      {wantsPdf && turn && <ToolRow card tool={tool(turn)} why="then come back here" then={slug} />}
    </Layout>
  );
}

function Locked({ slug, info }: { slug: string; info: DocInfo }) {
  const desk = useDesk();
  const ours = desk.canUndo && desk.edits.at(-1) === "encrypt";
  const reads = tool(slug).opensLocked;
  return (
    <Layout
      stage={<Pages file={desk.file!} />}
      act={
        ours ? (
          <div className="act">
            <button className="btn-primary" onClick={desk.undo}>
              Take the password off again
            </button>
          </div>
        ) : undefined
      }
    >
      <PanelHead slug={slug} />
      {ours ? (
        <Note>Your PDF has a password now, so it can’t be changed. Take it off, make the change, then add it again.</Note>
      ) : (
        <>
          <Note>
            {reads
              ? "This PDF needs its password. Enter it once, then carry on here."
              : `This PDF ${info.locked ? "needs its password" : "is protected against changes"}. pulp can only work on an open copy, and its pages are pictures: the text in it can’t be selected or changed.`}
          </Note>
          <ToolRow card tool={tool("unlock")} then={slug} />
        </>
      )}
    </Layout>
  );
}

export function FileCard({ file }: { file: File }) {
  return <Empty text={`${file.name}, ${formatSize(file.size)}`} />;
}

export function TextStage({ text }: { text: string }) {
  return (
    <div className="mx-auto max-w-[860px] p-4 lg:p-7">
      <pre className="max-h-[52dvh] overflow-auto whitespace-pre-wrap rounded-2xl bg-[var(--raised)] p-5 font-sans text-[15px] leading-relaxed shadow-sm lg:max-h-none">{text}</pre>
    </div>
  );
}

// --- results --------------------------------------------------------------------

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // no clipboard on plain http: fall back to a selection copy
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function Result({ done }: { done: Done }) {
  const desk = useDesk();
  const file = desk.file!;
  const info = useInfo(file);
  const [side, setSide] = useState<"before" | "after">("after");
  const note = useId();
  const out = done.output;
  const name = out?.name ?? saveName(file, desk.edits);
  // a file from another device is neither the open one nor made from it
  const arrived = done.slug === "share" ? out : undefined;
  const next = arrived ? [] : suggest(desk.files, desk.active, info).filter((s) => s.slug !== done.slug && s.slug !== desk.wanted && !desk.edits.includes(s.slug));
  if (desk.wanted) next.unshift({ slug: desk.wanted, why: "where you were" });
  const back = !!out || !desk.canUndo;
  const locked = desk.canUndo && desk.edits.at(-1) === "encrypt";
  const [password, setPassword] = useState("");

  const save = async () => {
    if (!out) return desk.save();
    download(out, out.name, out.type);
    done.onSaved?.();
    desk.toast(`Saved ${out.name}`);
  };
  const ext = name.split(".").pop()!.toLowerCase();
  const what = { pdf: "PDF", zip: "ZIP", txt: "text file", docx: "Word file", xlsx: "Excel file", jpg: "picture", png: "picture" }[ext] ?? "file";

  return (
    <Layout
      reading={side === "after"} // find looks through the open file, not the one before the step
      stage={
        arrived ? (
          <FileCard file={arrived} />
        ) : done.text !== undefined ? (
          <TextStage text={done.text || "pulp found no words in this PDF."} />
        ) : (
          <>
            {done.before && (
              <div className="sticky top-0 z-10 mx-auto w-[220px] pt-3 lg:pt-4">
                <Segment
                  label="Show"
                  showLabel={false}
                  value={side}
                  options={[
                    { value: "before", label: "Before" },
                    { value: "after", label: "After" },
                  ]}
                  onChange={setSide}
                />
              </div>
            )}
            <Pages key={side} select={side === "after"} file={side === "before" && done.before ? done.before : file} />
          </>
        )
      }
      act={
        <div className="act">
          <button className="btn-primary" data-main data-save onClick={save}>
            <Icon name="download" size={19} />
            Save {what}
          </button>
        </div>
      }
    >
      <div className="flex items-end gap-4">
        <Bot tint="yellow" size={52} mood="done" />
        <Title result about={done.note ? note : undefined}>
          {done.title}
        </Title>
      </div>
      {done.sizes && <Sizes before={done.sizes[0]} after={done.sizes[1]} />}
      {done.note && (
        <div id={note}>
          <Note>{done.note}</Note>
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        {done.text ? (
          <button className="btn" onClick={async () => {
            const copied = await copyText(done.text!);
            if (copied) done.onSaved?.();
            desk.toast(copied ? "Copied" : "Select the text and copy it yourself: this browser blocked it");
          }}>
            <Icon name="copy" size={17} />
            Copy text
          </button>
        ) : null}
        <button className="btn" onClick={() => (back ? desk.dismiss() : desk.undo())}>
          <Icon name={back ? "arrow-left" : "undo-2"} size={17} />
          {back ? "Back" : "Undo"}
        </button>
        {locked && (
          <button className="btn" onClick={async () => setPassword(password ? "" : ((await import("@/lib/doc")).passwordOf(file) ?? ""))}>
            <Icon name={password ? "eye-off" : "eye"} size={17} />
            {password ? "Hide the password" : "Show the password"}
          </button>
        )}
      </div>
      {password && <p className="whitespace-pre-wrap break-all font-mono text-[15px]">{password}</p>}
      {!locked && next.length > 0 && (
        <div className="grid gap-2">
          <h2 className="mt-2 font-display text-[17px] font-bold">Next</h2>
          {next.slice(0, 3).map((s) => (
            <ToolRow key={s.slug} card tool={tool(s.slug)} why={s.why} />
          ))}
          <button className="row" style={{ paddingLeft: 14 }} onClick={() => void desk.go("")}>
            <span className="flex-1 font-medium">Everything else</span>
            <Icon name="chevron-right" size={18} className="mr-1 text-muted-foreground" />
          </button>
        </div>
      )}
    </Layout>
  );
}

export function Sizes({ before, after }: { before: number; after: number }) {
  return (
    <dl className="grid gap-2.5 text-[14.5px] tabular-nums">
      {(
        [
          ["Before", before, "hsl(var(--foreground) / 0.28)"],
          ["After", after, "var(--tint-green)"],
        ] as const
      ).map(([k, n, colour]) => (
        <div key={k} className="grid grid-cols-[52px_1fr_auto] items-center gap-3">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="h-3 rounded-full" style={{ width: `${Math.max(2, (n / Math.max(before, after)) * 100)}%`, background: colour }} />
          <dd className="font-semibold">{formatSize(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

// --- the front page -----------------------------------------------------------------

export function Home() {
  const desk = useDesk();
  const { file, files, active, arrival } = desk;
  const info = useInfo(file);

  if (!file || arrival) {
    return (
      <main className="mx-auto w-full max-w-[1120px] px-4 pb-10 sm:px-6">
        <Drop
          big
          title={
            <>
              <span className="pointer-coarse:hidden">Drop a PDF here</span>
              <span className="hidden pointer-coarse:inline">Open a PDF</span>
            </>
          }
        >
          <p className="text-balance text-[17px] leading-relaxed text-muted-foreground">Photos, Word, Excel and CSV files work too.</p>
        </Drop>
        <Facts />
        <div className="mt-9">
          <Finder wide />
        </div>
      </main>
    );
  }
  if (desk.canUndo && desk.edits.at(-1) === "encrypt") {
    return (
      <Layout
        stage={<Pages file={file} />}
        act={
          <div className="act">
            <button className="btn-primary" data-main data-save onClick={() => void desk.save()}>
              <Icon name="download" size={19} />
              Save PDF
            </button>
          </div>
        }
      >
        <PanelHead title="It has a password now" />
        <Note>To change it further, take the password off, make the change, then add it again.</Note>
        <button className="btn w-fit" onClick={desk.undo}>
          <Icon name="undo-2" size={17} />
          Take the password off
        </button>
      </Layout>
    );
  }
  const kind = kindOf(file);
  const waiting = kind === "pdf" && !info;
  const next = suggest(files, active, info);
  return (
    <Layout
      stage={
        kind === "pdf" || kind === "image" ? <Pages select file={file} /> : <FileCard file={file} />
      }
    >
      <PanelHead title={files.length > 1 ? `What next with these ${files.length}?` : "What next?"} />
      {!waiting && (
        <div className="fade-in grid gap-2">
          {next.map((s) => (
            <ToolRow key={s.slug} card tool={tool(s.slug)} why={s.why} />
          ))}
        </div>
      )}
      <div className="mt-1">
        <Finder />
      </div>
    </Layout>
  );
}
