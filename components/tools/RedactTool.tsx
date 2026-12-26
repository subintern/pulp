"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { boxStyle, Loupe } from "@/components/Reader";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { fileId, type DocInfo } from "@/lib/files";
import { bytesOf, engine, type JobContext } from "@/lib/engine";
import { openDoc, rasterPage } from "@/lib/doc";
import { pdfText, warmPdfText, type Place } from "@/lib/pdf-text";
import { pagePictures } from "@/lib/raster";
import { PATTERNS } from "@/lib/scanner";
import { Say } from "@/lib/say";
import { exactWords, findAll, pageWords, wordRule, wordsInside, type Box, type Hit, type Rule } from "@/lib/text";

interface Mark {
  id: number;
  page: number; // from 1
  boxes: Box[];
  /** the words underneath; empty for a drawn box until it is looked up */
  text: string;
  /** what fields and comments under a drawn box say; missing until it is looked up */
  held?: string[];
  /** its characters in the page's text, when it was found or selected there */
  span?: [number, number];
  /** which search it came from; drawn boxes have none */
  from?: string;
  on: boolean;
}

const KINDS: { name: string; types: string[] }[] = [
  { name: "Phone numbers", types: ["PHONE"] },
  { name: "Emails", types: ["EMAIL"] },
  { name: "Card numbers", types: ["CREDIT_CARD"] },
  { name: "Aadhaar, PAN, passport, GST", types: ["AADHAAR", "PAN", "PASSPORT", "GST"] },
  { name: "Bank details", types: ["BANK_ACCOUNT", "IFSC"] },
  { name: "Birth dates", types: ["DATE_OF_BIRTH"] },
];

/** Off since 26 December 2026: blacked-out text stayed in links, comments and form fields of the saved file. Remove with the repair. */
const PAUSED: boolean = true;

export function RedactTool() {
  return <Workspace slug="redact">{({ file, info }) => (PAUSED ? <Layout stage={<Pages file={file} />}><PanelHead slug="redact" /><p role="alert" className="text-[15px] leading-relaxed">Switched off for now. Text could stay in links, comments and form fields of the saved file. Your PDF is unchanged.</p></Layout> : info ? <Redact key={file.name + file.size + file.lastModified} file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="redact" /></Layout>)}</Workspace>;
}

const PICKED = "picked on the page";
let nextMark = 1;
const marksOf = (hits: Hit[], from: string): Mark[] => hits.map((h) => ({ id: nextMark++, page: h.page, boxes: h.boxes, text: h.text, span: h.span, from, on: true }));
const near = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const wordsOf = (m: Mark) => [m.text, ...(m.held ?? [])].filter((t) => t.trim());
const nameOf = (m: Mark) => wordsOf(m)[0] ?? "";

/** The words and values a drawn box takes with it. */
async function under(file: File, page: number, box: Box) {
  const words = await exactWords(file, page);
  return { text: wordsInside(words, box), held: words.held.filter((h) => h.shown && h.box && near(h.box, box)).map((h) => h.text.trim()) };
}

/** Pages with next to no text: Find sees nothing there, a visitor might. */
async function wordless(file: File, pages: number): Promise<number[]> {
  const out: number[] = [];
  for (let n = 1; n <= pages; n++) if ((await pageWords(file, n)).text.replace(/\s/g, "").length < 20) out.push(n);
  return out;
}

/** "page 3", "pages 2–4, 7" */
function pagesOf(list: number[]): string {
  const runs: [number, number][] = [];
  for (const n of list) {
    const last = runs.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  const some = runs.slice(0, 6).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  return `page${list.length > 1 ? "s" : ""} ${some.join(", ")}${runs.length > 6 ? "…" : ""}`;
}

/** A little wider than the letters, so no edge of a glyph shows. Measured by the height of
 * the letters, which is the narrow side of the box also when the text runs up the page. */
function padded(b: Box, [w, h]: [number, number]): Box {
  const letters = Math.min(b.w * w, b.h * h);
  const [px, py] = [(letters * 0.1) / w, (letters * 0.08) / h];
  return { x: b.x - px, y: b.y - py, w: b.w + 2 * px, h: b.h + 2 * py };
}

function Redact({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const { toast } = desk;
  const job = useJob();
  const finder = useJob();
  const [start] = useState(() => {
    const i = desk.intent.current;
    if (i?.tool !== "redact") return null;
    desk.intent.current = null;
    return i;
  });
  // kept with the file, so undo and a detour bring them back
  const [marks, setMarks] = useKept<Mark[]>(`redact.${fileId(file)}`, []);
  const [picked] = useState(() => marksOf(start?.marks ?? [], PICKED));
  useEffect(() => {
    if (picked.length) setMarks((old) => [...old.filter((o) => !picked.some((p) => p.page === o.page && p.text === o.text && near(p.boxes[0], o.boxes[0]))), ...picked]);
  }, [picked, setMarks]);
  const [unread, setUnread] = useState<number[]>([]);
  const [at, setAt] = useState((start?.marks?.[0]?.page ?? 1) - 1);
  const [query, setQuery] = useState(start?.find ?? "");
  const [focus, setFocus] = useState<number | null>(null);
  const [drawing, setDrawing] = useState<Box | null>(null);
  const [touch, setTouch] = useState<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const on = marks.filter((m) => m.on);

  useEffect(() => void warmPdfText(), []); // loads while the visitor is still marking

  const { start: startFind } = finder;
  const search = useCallback(
    (name: string, rules: Rule[]) =>
      startFind(async (ctx) => {
        const hits = await findAll(file, info.pages, rules, ctx.signal, (done) => ctx.progress("Looking", done), true);
        const bare = await wordless(file, info.pages);
        ctx.signal.throwIfAborted();
        setUnread(bare);
        if (!hits.length) return toast(bare.length === info.pages ? "The pages are pictures, so there are no words to find. Drag over them instead." : `No ${name.toLowerCase()} found. Look yourself too: pulp can miss some.`);
        setMarks((m) => [...m.filter((x) => x.from !== name), ...marksOf(hits, name)]);
        setAt(hits[0].page - 1);
      }),
    [file, info, startFind, toast, setMarks]
  );
  const findWords = useCallback(
    (q: string) => {
      const rule = wordRule(q, true);
      if (rule) void search(`“${q.trim()}”`, [rule]);
    },
    [search]
  );
  useEffect(() => {
    if (start?.find) findWords(start.find);
  }, [start, findWords]);

  const toggleKind = (kind: (typeof KINDS)[number]) => {
    if (marks.some((m) => m.from === kind.name)) return setMarks((m) => m.filter((x) => x.from !== kind.name));
    void search(kind.name, kind.types.map((t) => ({ regex: PATTERNS[t].regex, accept: PATTERNS[t].validate })));
  };

  // --- drawing by hand ---
  const point = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const a = from.current;
    if (!a) return;
    const b = point(e);
    setDrawing({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
    if (e.pointerType === "touch") setTouch({ ...b, clientX: e.clientX, clientY: e.clientY });
  };
  const up = () => {
    from.current = null;
    setTouch(null);
    setDrawing(null);
    if (!drawing || drawing.w < 0.004 || drawing.h < 0.004) return;
    const mark: Mark = { id: nextMark++, page: at + 1, boxes: [drawing], text: "", on: true };
    setMarks((m) => [...m, mark]);
    void under(file, at + 1, drawing).then((found) => setMarks((all) => all.map((m) => (m.id === mark.id ? { ...m, ...found } : m))));
  };
  const flip = (ids: number[], value: boolean) => setMarks((all) => all.map((m) => (ids.includes(m.id) ? { ...m, on: value } : m)));

  // --- the review list: the same words once, with every place they stand ---
  const groups = useMemo(() => {
    const map = new Map<string, Mark[]>();
    for (const m of marks) {
      const key = m.from ? m.text.toLowerCase() : `#${m.id}`;
      map.set(key, [...(map.get(key) ?? []), m]);
    }
    return [...map.values()];
  }, [marks]);
  const show = (list: Mark[]) => {
    const i = list.findIndex((m) => m.id === focus);
    const next = list[(i + 1) % list.length];
    setFocus(next.id);
    setAt(next.page - 1);
  };
  useEffect(() => {
    if (focus !== null) document.querySelector(`[data-mark="${focus}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, at]);

  const run = async (): Promise<File | false> => {
    let made = false as File | false;
    await job.start(async (ctx) => {
      // A click on Black out can beat the text lookup for the last hand-drawn box.
      const marks = await Promise.all(on.map(async (m) => (m.from || m.held ? m : { ...m, ...(await under(file, m.page, m.boxes[0])) })));
      ctx.signal.throwIfAborted();
      const covered = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
      const boxesOn = (page: number) => on.filter((m) => m.page === page).flatMap((m) => (m.from ? m.boxes.map((b) => padded(b, info.sizes[page - 1])) : m.boxes));
      const check = (f: File, pictured: boolean) => prove(file, f, pictured, marks, covered, boxesOn, info.pages, ctx);
      const asFile = (bytes: Uint8Array) => new File([bytes as BlobPart], file.name, { type: "application/pdf" });

      // first choice: take the words and pixels out of the page and leave the rest as it is
      ctx.progress("Blacking out");
      let next: File | null = null;
      let proof: Checked | null = null;
      let cleared: Place[] = [];
      let files = false;
      try {
        const areas = covered.map((page) => {
          const [w, h] = info.sizes[page - 1];
          return { page: page - 1, rects: boxesOn(page).map((b): [number, number, number, number] => [b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h]) };
        });
        const { bytes, report } = await pdfText("remove", { bytes: await bytesOf(file), areas, terms: [...new Set(marks.flatMap(wordsOf))] }, ctx.signal);
        ({ cleared, files } = report);
        if (!(await engine("hasEmbeddedFiles", { bytes }, ctx.signal))) {
          next = asFile(bytes);
          proof = await check(next, false);
        }
      } catch {
        ctx.signal.throwIfAborted();
        next = null;
      }

      // An unmarked page can still reference the original via shared resources,
      // links or form widgets. Never copy any source objects into the fallback.
      const pictured = !next || !proof?.solid;
      if (pictured) next = asFile(await asPictures(file, boxesOn, ctx));
      const result = next as File;
      const final = pictured || !proof ? await check(result, true) : proof;
      ctx.signal.throwIfAborted();
      if (!final.solid) throw new Say("The new file failed the blackout check. Enlarge the boxes and try again.");

      desk.commit(result, {
        slug: "redact",
        edit: "redact",
        title: `${on.length} ${on.length === 1 ? "area" : "areas"} blacked out`,
        note: (
          <Proof
            {...final}
            pictured={pictured}
            look={proof?.look ?? []}
            cleared={pictured ? [] : [...new Set(cleared.map((c) => c.place))]}
            files={files && !pictured}
            onAgain={(text) => {
              desk.intent.current = { tool: "redact", find: text };
              void desk.go("redact");
            }}
          />
        ),
      });
      // whatever the proof has to say is read before the file goes anywhere
      const { left, edges, short, unread, pictures, gone } = final;
      if (!pictured && !left.length && !edges.length && !short.length && !cleared.length && !files && !(gone.length && unread.length + pictures.length)) made = result;
    });
    return made;
  };

  // leaving for another tool, or pressing Save, blacks out what is marked
  const { pending } = desk;
  const leave = async () => {
    if (!finder.running) return run();
    toast("Still looking for places to black out. Try again in a moment.");
    return false as const;
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const marked = on.length > 0;
  useEffect(() => {
    pending.current = marked ? () => leaveRef.current() : null;
    if (!marked) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [marked, pending]);
  useEffect(() => () => void (pending.current = null), [pending]);

  return (
    <Layout
      mode="flow"
      stage={
        <OnePage file={file} info={info} at={at} onAt={setAt} marks={(p) => marks.some((m) => m.on && m.page === p + 1)}>
          {() => (
            <div
              ref={layer}
              className="absolute inset-0 cursor-crosshair"
              style={{ touchAction: "none" }}
              data-draw
              inert={job.running}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                from.current = point(e);
              }}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              {marks
                .filter((m) => m.page === at + 1)
                .map((m) =>
                  (m.from ? m.boxes.map((b) => padded(b, info.sizes[at])) : m.boxes).map((b, i) => (
                    <button
                      key={`${m.id}-${i}`}
                      className="mark"
                      data-off={!m.on || undefined}
                      data-focus={focus === m.id || undefined}
                      data-mark={m.id}
                      style={boxStyle(b)}
                      aria-label={`${m.on ? "Keep" : "Black out"} ${nameOf(m) || "this area"}`}
                      aria-pressed={m.on}
                      tabIndex={i ? -1 : 0}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => (m.from ? flip([m.id], !m.on) : setMarks((all) => all.filter((x) => x.id !== m.id)))}
                    />
                  ))
                )}
              {drawing && <span className="mark" style={boxStyle(drawing)} />}
              <Loupe canvas={touch ? (layer.current?.parentElement?.querySelector("canvas") ?? null) : null} at={touch} />
            </div>
          )}
        </OnePage>
      }
      act={<Act job={job} label={on.length ? `Black out ${on.length} ${on.length === 1 ? "area" : "areas"}` : "Black out"} disabled={!on.length || finder.running} why={finder.running ? "Still looking for more." : "Find something, or drag over it on the page."} onRun={run} />}
    >
      <PanelHead slug="redact" />
      <form
        className="flex gap-2"
        inert={job.running}
        onSubmit={(e) => {
          e.preventDefault();
          findWords(query);
        }}
      >
        <input className="field min-w-0 flex-1" aria-label="Words to black out" placeholder="A name, a number…" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" autoComplete="off" />
        <button className="btn" disabled={!query.trim() || finder.running}>
          Find
        </button>
      </form>
      <div className="chips" inert={job.running}>
        {KINDS.map((k) => (
          <button key={k.name} className="btn btn-tight btn-pick" aria-pressed={marks.some((m) => m.from === k.name)} disabled={finder.running} onClick={() => toggleKind(k)}>
            {k.name}
          </button>
        ))}
      </div>
      {finder.running && <p role="status" className="text-[14px] text-muted-foreground">{finder.label}{finder.done !== undefined && `, ${Math.round(finder.done * 100)}%`}</p>}
      {finder.error && <p role="alert" className="text-[14px] text-destructive">The search stopped early. {finder.error}</p>}
      {unread.length > 0 && <Note>Find sees no words on {pagesOf(unread)}. Look there yourself.</Note>}
      {groups.length > 0 ? (
        <ul className="grid gap-1.5" aria-label="Marked places" inert={job.running}>
          {groups.map((list) => {
            const all = list.every((m) => m.on);
            const pages = [...new Set(list.map((m) => m.page))];
            return (
              <li key={list[0].id} className="flex items-center gap-1 rounded-2xl border border-border pr-1">
                <label className="tick">
                  <input type="checkbox" checked={all} aria-label={`Black out ${nameOf(list[0]) || "this area"}`} onChange={() => flip(list.map((m) => m.id), !all)} />
                </label>
                <button className="min-h-12 min-w-0 flex-1 py-1.5 text-left leading-tight" onClick={() => show(list)}>
                  <span className="line-clamp-2 break-words text-[15px] font-medium">{nameOf(list[0]) || "An area without text"}</span>
                  <span className="text-[13px] text-muted-foreground">
                    {list.length > 1 && `${list.length} places, `}page {pages.slice(0, 6).join(", ")}
                    {pages.length > 6 && "…"}
                  </span>
                </button>
                <button className="icon-btn" aria-label={`Forget ${nameOf(list[0]) || "this area"}`} onClick={() => setMarks((m) => m.filter((x) => !list.includes(x)))}>
                  <Icon name="x" size={17} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <Note>Or drag over names, numbers or pictures on the page.</Note>
      )}
      <Note>Review the marked areas before saving. If the file can’t be edited safely, every page becomes a picture.</Note>
    </Layout>
  );
}

// --- proof ------------------------------------------------------------------------

interface Left {
  text: string;
  /** "on page 2 and in a bookmark" */
  where: string;
  /** Find can mark it there */
  again: boolean;
}

interface Checked {
  gone: string[];
  left: Left[];
  /** pages where a letter of a marked word may have stayed beside its box */
  edges: number[];
  /** pages without words to look through, or with letters nobody can name */
  unread: number[];
  /** other pages with pictures */
  pictures: number[];
  /** words too short to look for in every part of the file */
  short: string[];
  /** pages where only the check saw a marked word */
  look: number[];
  /** in the new file every box is solid black and no text stands inside one */
  solid: boolean;
}

/** The older way: draw the pages, paint the boxes, keep only the picture. */
async function asPictures(file: File, boxesOn: (page: number) => Box[], ctx: JobContext): Promise<Uint8Array> {
  const pictures = await pagePictures(file, ctx, {
    scale: 3,
    quality: 0.95,
    label: "Blacking out",
    paint: (canvas, page) => {
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#000";
      for (const b of boxesOn(page)) {
        const x = Math.floor(b.x * canvas.width), y = Math.floor(b.y * canvas.height);
        g.fillRect(x, y, Math.ceil((b.x + b.w) * canvas.width) - x, Math.ceil((b.y + b.h) * canvas.height) - y);
      }
    },
  });
  return engine("assemble", { pages: pictures }, ctx.signal);
}

interface Bookmark {
  title: string;
  items: Bookmark[];
}

/** Text a file carries outside its pages, and the place to name for it. */
async function hiddenText(file: File, pages: number): Promise<{ place: string; text: string }[]> {
  const doc = await openDoc(file);
  const out: { place: string; text: string }[] = [];
  const add = (place: string, v: unknown) => {
    if (v != null) out.push({ place, text: String(v) });
  };
  const { info, metadata } = await doc.getMetadata();
  const { Custom, ...own } = info as Record<string, unknown>;
  for (const v of [...Object.values(own), ...Object.values(Custom ?? {})]) if (typeof v === "string") add("in the document properties", v);
  for (const v of Object.values((metadata?.getAll() ?? {}) as Record<string, unknown>)) add("in the document properties", v);
  const walk = (items: Bookmark[] | null) => {
    for (const i of items ?? []) {
      add("in a bookmark", i.title);
      walk(i.items);
    }
  };
  walk((await doc.getOutline()) as Bookmark[] | null);
  for (let n = 1; n <= pages; n++) {
    for (const h of (await pageWords(file, n)).held) {
      if (h.kind === "an attached file") throw new Error("The PDF still contains a file attachment");
      add(`in ${h.kind} on page ${n}`, h.text);
    }
  }
  const fields = await doc.getFieldObjects();
  for (const entries of Object.values(fields ?? {})) {
    for (const field of entries) {
      const { value, defaultValue } = field as { value?: unknown; defaultValue?: unknown };
      for (const v of [value, defaultValue]) add("in a form field", v);
    }
  }
  return out;
}

const EDGES = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;
/** The same words, not as a part of longer ones. */
const alone = (text: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${wordRule(text)!.regex.source}(?![\\p{L}\\p{M}\\p{N}])`, "iu");

/** The names and numbers in a marked passage, each with its neighbours: “Ravi Kumar” out of “Name: Ravi Kumar”. */
function namesIn(text: string, ordinary: Set<string>): string[][] {
  const runs: string[][] = [[]];
  for (const raw of text.split(/\s+/)) {
    const word = raw.replace(EDGES, "");
    const telling = word.length > 2 && !raw.endsWith(":") && (/[\d@]/.test(word) || (/^[\p{Lu}\p{Lo}]/u.test(word) && !ordinary.has(word.toLowerCase())));
    if (telling) runs.at(-1)!.push(word);
    if (!telling || /[,;.]$/.test(raw)) runs.push([]);
  }
  return runs.filter((r) => r.length);
}

/** Whether a page shows more than it did without the marked words: then a letter of one has stayed. */
function lettersLeft(was: string, spans: [number, number][], now: string): boolean {
  let i = 0;
  const left = now.replace(/\s/g, "");
  for (let k = 0; k < was.length && i < left.length; k++) if (was[k] === left[i] && !spans.some(([a, b]) => k >= a && k < b)) i++;
  return i < left.length;
}

/** Read the new file from scratch and look for what should be gone. */
async function prove(was: File, next: File, pictured: boolean, marks: Mark[], covered: number[], boxesOn: (page: number) => Box[], pages: number, ctx: JobContext): Promise<Checked> {
  ctx.progress("Checking the new file");
  const doc = await openDoc(next);
  if (doc.numPages !== pages || Object.keys((await doc.getAttachments()) ?? {}).length) {
    throw new Error("The new PDF has missing pages or attachments to remove");
  }
  let solid = true;
  const edges: number[] = [];
  for (const page of covered) {
    ctx.signal.throwIfAborted();
    const words = await exactWords(next, page);
    const spans = marks.flatMap((m) => (m.page === page && m.span ? [m.span] : []));
    if (spans.length && lettersLeft((await pageWords(was, page)).text, spans, words.text)) edges.push(page);
    const canvas = await rasterPage(doc, page, { scale: 1.5 });
    const g = canvas.getContext("2d")!;
    for (const b of boxesOn(page)) {
      if (wordsInside(words, b)) solid = false;
      const [w, h] = [Math.max(1, Math.floor(b.w * canvas.width * 0.8)), Math.max(1, Math.floor(b.h * canvas.height * 0.6))];
      const { data } = g.getImageData(Math.round((b.x + b.w * 0.1) * canvas.width), Math.round((b.y + b.h * 0.2) * canvas.height), w, h);
      for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 150) solid = false;
    }
  }

  const texts: string[] = [];
  for (let n = 1; n <= pages; n++) {
    ctx.signal.throwIfAborted();
    texts.push((await pageWords(next, n)).text);
    ctx.progress("Checking the new file", n / pages);
  }
  const low = texts.map((t) => t.toLowerCase());
  const hidden = await hiddenText(next, pages);

  // what Find found is looked for the way Find does; the words under a drawn box as whole words
  const marked = new Map<string, { text: string; rule: RegExp; sure: boolean }>();
  for (const m of marks) {
    for (const t of wordsOf(m)) {
      const found = !!m.from && m.from !== PICKED;
      const text = found ? t : t.replace(EDGES, "");
      if (!text) continue;
      const key = text.toLowerCase();
      const sure = !edges.includes(m.page) && (marked.get(key)?.sure ?? true);
      marked.set(key, { text, rule: found ? wordRule(text, true)!.regex : alone(text), sure });
    }
  }
  const ordinary = new Set(texts.flatMap((t) => t.match(/(?<!\p{L})\p{Ll}+(?!\p{L})/gu) ?? []));
  const names = [...marked.values()].flatMap((m) => namesIn(m.text, ordinary));

  // the second reading, from the raw file: a marked word that Find does not see is not gone
  const words = [...new Set([...marked.values()].map((m) => m.text).concat(names.map((n) => n.join(" ")), names.flat()))];
  const { leaks: inside, blind, ...bare } = await engine("leaks", { bytes: await bytesOf(next), words, seen: texts }, ctx.signal);
  const unseen = inside.filter((l) => !l.seen && marked.has(l.term.toLowerCase()));
  if (blind || unseen.length) solid = false;

  const unread = pictured ? [] : [...new Set([...(await wordless(was, pages)), ...bare.unread])].sort((a, b) => a - b);
  const pictures = pictured ? [] : bare.pictures.filter((n) => !unread.includes(n));
  const look = [...new Set(unseen.flatMap((l) => l.page ?? []))];
  const checked: Checked = { gone: [], left: [], edges, unread, pictures, short: [], look, solid };
  const seen = new Map<string, boolean>();
  const stands = (text: string, rule: RegExp, claimed: boolean): boolean => {
    const key = text.toLowerCase();
    const known = seen.get(key);
    if (known !== undefined) return known;
    const first = key.split(/\s+/)[0];
    // pages that draw it: as Find reads them, or, for a marked word, as a part of a longer word or where only the check sees it
    const drawn = inside.filter((l) => l.term === text && l.place === `on page ${l.page}` && (claimed || !l.seen)).map((l) => l.page!);
    const on = [...new Set([...texts.flatMap((t, i) => ((claimed || low[i].includes(first)) && t.search(rule) >= 0 ? [i + 1] : [])), ...drawn])].sort((a, b) => a - b);
    const all = [...new Set([...hidden.filter((h) => h.text.search(rule) >= 0).map((h) => h.place), ...inside.filter((l) => l.term === text && l.place !== `on page ${l.page}`).map((l) => l.place)])];
    const places = all.filter((p) => !all.some((q) => q !== p && q.startsWith(p))); // "in a link" says less than "in a link on page 3"
    seen.set(key, on.length + places.length > 0);
    if (!on.length && !places.length) return false;
    const where = [on.length ? `on ${pagesOf(on)}` : "", ...places.slice(0, 3), places.length > 3 ? `in ${places.length - 3} more places` : ""].filter(Boolean).join(" and ");
    checked.left.push({ text, where, again: on.length > 0 || places.some((p) => /^in (a link|a comment|a form field|the hint of a form field) on page/.test(p)) });
    return true;
  };
  for (const { text, rule, sure } of marked.values()) {
    if (!stands(text, rule, true) && sure) checked.gone.push(text);
    if (!pictured && text.replace(/[^\p{L}\p{N}]/gu, "").length < 3) checked.short.push(text);
  }
  for (const run of names) if (!stands(run.join(" "), alone(run.join(" ")), false)) for (const word of run) stands(word, alone(word), false);
  return checked;
}

const cut = (t: string) => `“${t.length > 40 ? `${t.slice(0, 38)}…` : t}”`;
const quoted = (texts: string[]) => texts.slice(0, 3).map(cut).join(", ") + (texts.length > 3 ? ` and ${texts.length - 3} more` : "");

function Proof({ gone, left, edges, unread, pictures, short, look, pictured, cleared, files, onAgain }: Checked & { pictured: boolean; cleared: string[]; files: boolean; onAgain: (text: string) => void }) {
  const rest = left.slice(5);
  return (
    <span className="grid gap-3" data-proof>
      <span className="flex gap-2.5 text-foreground">
        <Icon name={left.length || edges.length ? "triangle-alert" : "check"} size={19} className="mt-0.5 shrink-0" />
        <span>Checked the black boxes in the new PDF.{!pictured && gone.length > 0 && ` No matches for ${quoted(gone)} in searchable text or the hidden parts checked.`}</span>
      </span>
      {pictured && (
        <span>
          All pages are now pictures. Text can’t be selected. Check that each box covers its words, and look for visible copies on the other pages.
          {look.length > 0 && ` One may be on ${pagesOf(look)}, where Find could not mark it.`}
        </span>
      )}
      {(gone.length > 0 || left.length > 0) && unread.length > 0 && <span>pulp can’t read all words on {pagesOf(unread)}. Look there yourself.</span>}
      {(gone.length > 0 || left.length > 0) && pictures.length > 0 && <span>pulp can’t read words inside the pictures on {pagesOf(pictures)}. Look there yourself.</span>}
      {files && <span>The attached files were taken out too.</span>}
      {short.length > 0 && <span>{quoted(short)} {short.length === 1 ? "is" : "are"} too short to look for in every hidden part.</span>}
      {cleared.length > 0 && (
        <span>
          The same words were also taken out {cleared.slice(0, 4).join(", ")}
          {cleared.length > 4 && ` and in ${cleared.length - 4} more places`}.
        </span>
      )}
      {edges.length > 0 && (
        <span className="rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-foreground">
          Part of a marked word may still be readable beside its box on {pagesOf(edges)}. Look before you save. If it is, press Undo and drag a larger box over it.
        </span>
      )}
      {left.slice(0, 5).map((l) => (
        <span key={l.text} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-foreground">
          <span className="min-w-0 flex-1">
            {cut(l.text)} is still {l.where}.
          </span>
          {l.again && (
            <button className="btn btn-tight" onClick={() => onAgain(l.text)}>
              Find it
            </button>
          )}
          {l.where.includes("document properties") && <span className="w-full text-[13.5px] text-muted-foreground">“Remove hidden info” clears the document properties.</span>}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="text-foreground">
          Also still there: {rest.slice(0, 12).map((l) => `${cut(l.text)} ${l.where}`).join("; ")}
          {rest.length > 12 && `; and ${rest.length - 12} more`}.
        </span>
      )}
    </span>
  );
}
