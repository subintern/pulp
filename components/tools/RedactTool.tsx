"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { boxStyle, Loupe } from "@/components/Reader";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { encodeCanvas } from "@/lib/doc";
import { allBlack, blackBoxes, marksKey, nameWithout, notesKey, pixelsOf, type Mark } from "@/lib/marks";
import { NOT_KEPT, onlyPictures, pack, PHOTO, picturePdf, sharpness, type Saved } from "@/lib/picture-pdf";
import { onPages } from "@/lib/raster";
import { PATTERNS } from "@/lib/scanner";
import { Say } from "@/lib/say";
import { exactWords, findAll, pagesOf, wordRule, wordsInside, type Box, type Hit, type Rule } from "@/lib/text";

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
let nextMark = Date.now(); // marks that a reload brings back have lower ones
const marksOf = (hits: Hit[], from: string): Mark[] => hits.filter((h) => h.boxes.length).map((h) => ({ id: nextMark++, page: h.page, boxes: h.boxes, text: h.text, from, on: true }));
/** What the visitor has to look at: words in patterns, and words whose place is not sure. */
const notesOf = (hits: Hit[], from: string) => hits.filter((h) => h.pattern || !h.boxes.length).map((h) => ({ ...h, from }));
const near = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** What a drawn box covers, for the list: the words, else what was typed into a field there. */
async function under(file: File, page: number, box: Box): Promise<string> {
  const words = await exactWords(file, page);
  return [words, words.looks!].map((w) => wordsInside(w, box)).filter(Boolean).join(" ") || (words.held.find((h) => h.typed && near(h.box, box))?.text.trim() ?? "");
}

/** Pages without a word: Find sees nothing there, a visitor might. */
async function wordless(file: File, pages: number): Promise<number[]> {
  const out: number[] = [];
  for (let n = 1; n <= pages; n++) {
    const words = await exactWords(file, n);
    if (!(words.text + words.looks!.text).trim() && !words.held.some((h) => h.typed) && !words.patterns!.some((p) => p.text)) out.push(n);
  }
  return out;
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
  const [marks, setMarks] = useKept<Mark[]>(marksKey(file), []);
  // with the marks, because the words stay when nobody looks
  const [notes, setNotes] = useKept<(Hit & { from: string })[]>(notesKey(file), []);
  const [picked] = useState(() => marksOf(start?.marks ?? [], PICKED));
  useEffect(() => {
    // a found mark in the very same place gives way, one drawn by hand never does
    const same = (a: Mark, b: Mark) => a.page === b.page && JSON.stringify(a.boxes) === JSON.stringify(b.boxes);
    if (picked.length) setMarks((old) => [...old.filter((o) => !o.from || !picked.some((p) => same(o, p))), ...picked]);
    if (start?.marks) setNotes((old) => [...old.filter((x) => x.from !== PICKED), ...notesOf(start.marks!, PICKED)]);
  }, [start, picked, setMarks, setNotes]);
  const [unread, setUnread] = useState<number[]>([]);
  const [at, setAt] = useState((start?.marks?.[0]?.page ?? 1) - 1);
  const [query, setQuery] = useState(start?.find ?? "");
  const [focus, setFocus] = useState<number | null>(null);
  const [drawing, setDrawing] = useState<Box | null>(null);
  const [touch, setTouch] = useState<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const on = marks.filter((m) => m.on);
  const blackOn = (page: number) => blackBoxes(on.filter((m) => m.page === page), info.sizes[page - 1]);

  const { start: startFind } = finder;
  const search = useCallback(
    (name: string, rules: Rule[]) =>
      startFind(async (ctx) => {
        const hits = await findAll(file, info.pages, rules, ctx.signal, (done) => ctx.progress("Looking", done), true);
        const bare = await wordless(file, info.pages);
        ctx.signal.throwIfAborted();
        setUnread(bare);
        if (!hits.length) return toast(bare.length === info.pages ? "The pages are pictures, so there are no words to find. Drag over them instead." : `No ${name.toLowerCase()} found. Look yourself too: pulp can miss some.`);
        setNotes((old) => [...old.filter((x) => x.from !== name), ...notesOf(hits, name)]);
        setMarks((m) => [...m.filter((x) => x.from !== name), ...marksOf(hits, name)]);
        setAt(hits[0].page - 1);
      }),
    [file, info, startFind, toast, setMarks, setNotes]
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
    if (marks.some((m) => m.from === kind.name)) {
      setNotes((old) => old.filter((x) => x.from !== kind.name));
      return setMarks((m) => m.filter((x) => x.from !== kind.name));
    }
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
    void under(file, at + 1, drawing).then((text) => setMarks((all) => all.map((m) => (m.id === mark.id ? { ...m, text } : m))));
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
    if (focus !== null) document.querySelector(`[data-mark~="${focus}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, at]);

  // Every page becomes a picture with the boxes in it, in a new file that takes nothing else along:
  // what is left of a word in fonts, letter spacing, links or properties cannot be cleaned out one by one.
  const run = () =>
    job.start(async (ctx) => {
      const pages = await onPages(file, ctx, { scale: (page) => sharpness(info.sizes[page - 1]), label: "Blacking out" }, async (canvas, page, size) => {
        const g = canvas.getContext("2d")!;
        g.fillStyle = "#000";
        for (const b of blackOn(page)) g.fillRect(...pixelsOf(b, canvas.width, canvas.height));
        return { ...size, ...(await pack(g, canvas.width, canvas.height, () => encodeCanvas(canvas, "image/jpeg", PHOTO / 100))) };
      });
      ctx.progress("Checking the new file");
      const words = await Promise.all(on.map((m) => m.text || under(file, m.page, m.boxes[0])));
      const next = new File([picturePdf(pages)], nameWithout(file.name, words), { type: "application/pdf" });
      const checked = await onlyPictures(next, (picture, page) => {
        ctx.signal.throwIfAborted();
        ctx.progress("Checking the new file", page / info.pages);
        return blackIn(picture, blackOn(page));
      });
      ctx.signal.throwIfAborted();
      if (checked !== info.pages) throw new Say(NOT_KEPT);

      desk.commit(next, {
        slug: "redact",
        edit: "redact",
        title: `${on.length} ${on.length === 1 ? "area" : "areas"} blacked out`,
        note: (
          <span className="grid gap-3">
            <span className="flex gap-2.5">
              <Icon name="check" size={19} className="mt-0.5 shrink-0" />
              <span>Every page is a picture now, and the new PDF holds nothing else. Its text can’t be selected any more. “Read text from a scan” gets the words back.</span>
            </span>
            <span>Look over every page before you share it. Find does not see words inside pictures and drawings.</span>
          </span>
        ),
      });
    });

  // leaving for another tool, or pressing Save, blacks out what is marked
  const { pending } = desk;
  const leave = async (): Promise<false> => {
    if (finder.running) toast("Still looking for places to black out. Try again in a moment.");
    else if (!job.running) await run(); // else it is at it, and would start over
    return false; // the pages are looked over before the file goes anywhere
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
              {[true, false].flatMap((black) =>
                (black ? blackOn(at + 1) : marks.filter((m) => !m.on && m.page === at + 1).flatMap((m) => blackBoxes([m], info.sizes[at]))).map((b, i) => {
                  const its = marks.filter((m) => b.of.includes(m.id));
                  return (
                    <button
                      key={`${black}-${b.of.join("-")}-${i}`}
                      className="mark"
                      data-off={!black || undefined}
                      data-focus={b.of.includes(focus ?? 0) || undefined}
                      data-mark={b.of.join(" ")}
                      style={boxStyle(b)}
                      aria-label={`${black ? "Keep" : "Black out"} ${its.map((m) => m.text).filter(Boolean).join(", ") || "this area"}`}
                      aria-pressed={black}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => (its.some((m) => !m.from) ? setMarks((all) => all.filter((x) => !b.of.includes(x.id))) : flip(b.of, !black))}
                    />
                  );
                })
              )}
              {drawing && <span className="mark" style={boxStyle(drawing)} />}
              <Loupe canvas={touch ? (layer.current?.parentElement?.querySelector("canvas") ?? null) : null} at={touch} />
            </div>
          )}
        </OnePage>
      }
      act={<Act job={job} label={on.length ? `Black out ${on.length} ${on.length === 1 ? "area" : "areas"}` : "Black out"} disabled={!on.length || finder.running} why={finder.running ? "Still looking for more." : "Find something, or drag over it on the page."} extra={on.length > 0 && <p className="mb-2 text-center text-[13.5px] text-muted-foreground">Every page becomes a picture. Its text can’t be selected afterwards.</p>} onRun={() => void run()} />}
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
      {notes.map((n, i) => (
        <Note key={i}>
          {n.boxes.length ? `On page ${n.page} “${n.text}” is part of a pattern. The box there covers all that is filled with it.` : `pulp can’t mark “${n.text}” on page ${n.page}, so drag over it yourself.`}
        </Note>
      ))}
      {groups.length > 0 ? (
        <ul className="grid gap-1.5" aria-label="Marked places" inert={job.running}>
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
    </Layout>
  );
}

/** Is every box black in the saved picture? */
async function blackIn(saved: Saved, boxes: Box[]): Promise<boolean> {
  const canvas = document.createElement("canvas");
  const good = await allBlack(saved, boxes, async (jpeg) => {
    const picture = await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }));
    [canvas.width, canvas.height] = [picture.width, picture.height];
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(picture, 0, 0);
    picture.close();
    return g;
  });
  canvas.width = canvas.height = 0;
  return good;
}
