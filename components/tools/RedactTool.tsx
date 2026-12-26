"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useDesk } from "@/components/Desk";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { boxStyle, Loupe } from "@/components/Reader";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { bytesOf, engine, type JobContext } from "@/lib/engine";
import { openDoc, rasterPage } from "@/lib/doc";
import { pdfText, warmPdfText } from "@/lib/pdf-text";
import { pagePictures } from "@/lib/raster";
import { PATTERNS } from "@/lib/scanner";
import { Say } from "@/lib/say";
import { findAll, pageWords, wordRule, wordsInside, type Box, type Hit, type Rule } from "@/lib/text";

interface Mark {
  id: number;
  page: number; // from 1
  boxes: Box[];
  /** the words underneath; empty for a drawn box until it is looked up */
  text: string;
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

let nextMark = 1;
const marksOf = (hits: Hit[], from: string): Mark[] => hits.map((h) => ({ id: nextMark++, page: h.page, boxes: h.boxes, text: h.text, from, on: true }));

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
  const [marks, setMarks] = useState<Mark[]>(() => marksOf(start?.marks ?? [], "picked on the page"));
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
        const hits = await findAll(file, info.pages, rules, ctx.signal, (done) => ctx.progress("Looking", done));
        if (!hits.length) return toast(info.hasText ? `No ${name.toLowerCase()} in this PDF` : "The pages are pictures, so there are no words to find. Drag over them instead.");
        setMarks((m) => [...m.filter((x) => x.from !== name), ...marksOf(hits, name)]);
        setAt(hits[0].page - 1);
      }),
    [file, info, startFind, toast]
  );
  const findWords = useCallback(
    (q: string) => {
      const rule = wordRule(q);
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
    void pageWords(file, at + 1).then((w) => {
      const text = wordsInside(w, drawing);
      if (text) setMarks((all) => all.map((m) => (m.id === mark.id ? { ...m, text } : m)));
    });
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

  const run = () =>
    job.start(async (ctx) => {
      // A click on Black out can beat the text lookup for the last hand-drawn box.
      const marks = await Promise.all(on.map(async (m) => m.from || m.text ? m : {
        ...m, text: wordsInside(await pageWords(file, m.page), m.boxes[0]),
      }));
      ctx.signal.throwIfAborted();
      const covered = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
      const boxesOn = (page: number) => on.filter((m) => m.page === page).flatMap((m) => (m.from ? m.boxes.map((b) => padded(b, info.sizes[page - 1])) : m.boxes));
      const check = (f: File) => prove(f, marks, covered, boxesOn, info.pages, ctx);
      const asFile = (bytes: Uint8Array) => new File([bytes as BlobPart], file.name, { type: "application/pdf" });

      // first choice: take the words and pixels out of the page and leave the rest as it is
      ctx.progress("Blacking out");
      let next: File | null = null;
      let proof: Checked | null = null;
      try {
        const areas = covered.map((page) => {
          const [w, h] = info.sizes[page - 1];
          return { page: page - 1, rects: boxesOn(page).map((b): [number, number, number, number] => [b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h]) };
        });
        const { bytes } = await pdfText("remove", { bytes: await bytesOf(file), areas, terms: [...new Set(marks.map((m) => m.text).filter(Boolean))] }, ctx.signal);
        if (!(await engine("hasEmbeddedFiles", { bytes }, ctx.signal))) {
          next = asFile(bytes);
          proof = await check(next);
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
      const final = pictured || !proof ? await check(result) : proof;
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
            onAgain={(text) => {
              desk.intent.current = { tool: "redact", find: text };
              void desk.go("redact");
            }}
          />
        ),
      });
    });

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
                      aria-label={`${m.on ? "Keep" : "Black out"} ${m.text || "this area"}`}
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
      act={<Act job={job} label={on.length ? `Black out ${on.length} ${on.length === 1 ? "area" : "areas"}` : "Black out"} disabled={!on.length} why="Find something, or drag over it on the page." onRun={run} />}
    >
      <PanelHead slug="redact" />
      <form
        className="flex gap-2"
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
      <div className="chips">
        {KINDS.map((k) => (
          <button key={k.name} className="btn btn-tight btn-pick" aria-pressed={marks.some((m) => m.from === k.name)} disabled={finder.running} onClick={() => toggleKind(k)}>
            {k.name}
          </button>
        ))}
      </div>
      {finder.running && <p role="status" className="text-[14px] text-muted-foreground">{finder.label}{finder.done !== undefined && `, ${Math.round(finder.done * 100)}%`}</p>}
      {groups.length > 0 ? (
        <ul className="grid gap-1.5" aria-label="Marked places">
          {groups.map((list) => {
            const all = list.every((m) => m.on);
            const pages = [...new Set(list.map((m) => m.page))];
            return (
              <li key={list[0].id} className="flex items-center gap-1 rounded-2xl border border-border pr-1">
                <label className="tick">
                  <input type="checkbox" checked={all} aria-label={`Black out ${list[0].text || "this area"}`} onChange={() => flip(list.map((m) => m.id), !all)} />
                </label>
                <button className="min-h-12 min-w-0 flex-1 py-1.5 text-left leading-tight" onClick={() => show(list)}>
                  <span className="line-clamp-2 break-words text-[15px] font-medium">{list[0].text || "An area without text"}</span>
                  <span className="text-[13px] text-muted-foreground">
                    {list.length > 1 && `${list.length} places, `}page {pages.slice(0, 6).join(", ")}
                    {pages.length > 6 && "…"}
                  </span>
                </button>
                <button className="icon-btn" aria-label={`Forget ${list[0].text || "this area"}`} onClick={() => setMarks((m) => m.filter((x) => !list.includes(x)))}>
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

interface Checked {
  gone: string[];
  left: { text: string; where: string }[];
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

/** Text a file carries outside its pages: properties, bookmarks, notes and form values. */
async function hiddenText(file: File, pages: number): Promise<string> {
  const doc = await openDoc(file);
  const out: string[] = [];
  const { info, metadata } = await doc.getMetadata();
  for (const v of Object.values(info as Record<string, unknown>)) if (typeof v === "string") out.push(v);
  if (metadata) out.push(...Object.values(metadata.getAll() as Record<string, unknown>).map(String));
  const fields = await doc.getFieldObjects();
  for (const entries of Object.values(fields ?? {})) {
    for (const field of entries) {
      const { value, defaultValue } = field as { value?: unknown; defaultValue?: unknown };
      for (const v of [value, defaultValue]) if (v != null) out.push(String(v));
    }
  }
  const walk = (items: Bookmark[] | null) => {
    for (const i of items ?? []) {
      out.push(i.title);
      walk(i.items);
    }
  };
  walk((await doc.getOutline()) as Bookmark[] | null);
  for (let n = 1; n <= pages; n++) {
    for (const a of await (await doc.getPage(n)).getAnnotations()) {
      if (a.file) throw new Error("The PDF still contains a file attachment");
      for (const v of [a.contentsObj?.str, a.titleObj?.str, a.fieldValue, a.alternativeText, a.url]) if (v != null) out.push(String(v));
    }
  }
  return out.join("\n");
}

/** Read the new file from scratch and look for what should be gone. */
async function prove(next: File, marks: Mark[], covered: number[], boxesOn: (page: number) => Box[], pages: number, ctx: JobContext): Promise<Checked> {
  ctx.progress("Checking the new file");
  const doc = await openDoc(next);
  if (doc.numPages !== pages || Object.keys((await doc.getAttachments()) ?? {}).length) {
    throw new Error("The new PDF has missing pages or attachments to remove");
  }
  let solid = true;
  for (const page of covered) {
    ctx.signal.throwIfAborted();
    const words = await pageWords(next, page);
    const canvas = await rasterPage(doc, page, { scale: 1.5 });
    const g = canvas.getContext("2d")!;
    for (const b of boxesOn(page)) {
      if (wordsInside(words, b)) solid = false;
      const [w, h] = [Math.max(1, Math.floor(b.w * canvas.width * 0.8)), Math.max(1, Math.floor(b.h * canvas.height * 0.6))];
      const { data } = g.getImageData(Math.round((b.x + b.w * 0.1) * canvas.width), Math.round((b.y + b.h * 0.2) * canvas.height), w, h);
      for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 150) solid = false;
    }
  }
  const hidden = await hiddenText(next, pages);
  const texts = [...new Map(marks.filter((m) => m.text.trim()).map((m) => [m.text.toLowerCase(), m.text])).values()];
  const checked: Checked = { gone: [], left: [], solid };
  for (const [i, text] of texts.entries()) {
    ctx.progress("Checking the new file", i / texts.length);
    const rule = wordRule(text)!;
    const hits = await findAll(next, pages, [rule], ctx.signal);
    const on = [...new Set(hits.map((h) => h.page))];
    const elsewhere = new RegExp(rule.regex).test(hidden);
    if (on.length || elsewhere) {
      const where = [on.length ? `on page ${on.slice(0, 5).join(", ")}${on.length > 5 ? "…" : ""}` : "", elsewhere ? "in the hidden info" : ""].filter(Boolean).join(" and ");
      checked.left.push({ text, where });
    } else checked.gone.push(text);
  }
  return checked;
}

const quoted = (texts: string[]) => {
  const some = texts.slice(0, 3).map((t) => `“${t.length > 40 ? `${t.slice(0, 38)}…` : t}”`);
  return some.join(", ") + (texts.length > 3 ? ` and ${texts.length - 3} more` : "");
};

function Proof({ gone, left, pictured, onAgain }: Checked & { pictured: boolean; onAgain: (text: string) => void }) {
  return (
    <span className="grid gap-3" data-proof>
      <span className="flex gap-2.5 text-foreground">
        <Icon name={left.length ? "triangle-alert" : "check"} size={19} className="mt-0.5 shrink-0" />
        <span>Checked the black boxes in the new PDF.{!pictured && gone.length > 0 && ` No matches for ${quoted(gone)} in searchable text or the properties checked.`}</span>
      </span>
      {pictured && <span>All pages are now pictures. Text can’t be selected. Check the other pages for visible copies.</span>}
      {left.map((l) => (
        <span key={l.text} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-foreground">
          <span className="min-w-0 flex-1">
            “{l.text}” is still {l.where}.
          </span>
          {l.where.startsWith("on") ? (
            <button className="btn btn-tight" onClick={() => onAgain(l.text)}>
              Find it
            </button>
          ) : (
            <span className="w-full text-[13.5px] text-muted-foreground">“Remove hidden info” clears the title, author and dates.</span>
          )}
        </span>
      ))}
    </span>
  );
}
