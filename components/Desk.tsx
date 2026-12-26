"use client";

// The desk: the files a visitor has open, what was done to them, and the way
// back. It sits above every page, so moving between tools keeps the document.

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import Bot from "./Bot";
import { download } from "@/lib/pdf";
import { keep, keepText, keptText, moving, restoreKept } from "@/lib/keep";
import { ACCEPT, baseName, fileId, kindOf, type DocInfo } from "@/lib/files";
import { explain, notLoaded } from "@/lib/say";
import { marksKey, NAMELESS, notesKey, waitsForBlack } from "@/lib/marks";
import type { Hit } from "@/lib/text";
import { TOOLS } from "@/lib/tools";

/** One open document: a tab. */
interface Doc {
  file: File;
  /** what was done to get from the first file to this state */
  edits: string[];
  /** the way back: earlier states, or the whole set of files it was made from */
  past: (Pick<Doc, "file" | "edits"> | { docs: Doc[]; active: number })[];
  saved?: File;
}

interface Table {
  docs: Doc[];
  active: number;
}

/** The last thing a tool finished, shown until the visitor moves on. */
export interface Done {
  slug: string;
  title: string;
  note?: ReactNode;
  /** size before and after, when the size is the point */
  sizes?: [number, number];
  /** the document before this step, for the before/after switch */
  before?: File;
  /** something to save that is not the open PDF (text, Word, pictures, zip) */
  output?: File;
  /** text to show in place of the pages */
  text?: string;
  /** the visitor has the output now, saved or copied */
  onSaved?: () => void;
}

interface Arrival {
  x: number;
  y: number;
  name: string;
}

interface ToastState {
  id: number;
  text: string;
  /** until something else takes its place */
  stay?: boolean;
  action?: { label: string; run: () => void; stay?: boolean };
}

/** Something picked on the page for the next tool to start with. */
export type Intent = { tool: "edit-text"; page: number; x: number; y: number } | { tool: "redact"; marks?: Hit[]; find?: string };

interface DeskValue {
  files: File[];
  active: number;
  file: File | null;
  edits: string[];
  done: Done | null;
  canUndo: boolean;
  unsaved: boolean;
  busy: boolean;
  setBusy: (v: boolean) => void;
  arrival: Arrival | null;
  dragging: boolean;
  /** put files on the desk, each as its own tab */
  open: (files: File[], from?: { x: number; y: number }) => Promise<void>;
  setFiles: (files: File[]) => void;
  setActive: (i: number) => Promise<void>;
  /** a tool changed the document: this becomes the open file */
  commit: (file: File, done: Omit<Done, "before"> & { edit: string; from?: File[] }) => void;
  finish: (done: Done) => void;
  dismiss: () => void;
  undo: () => void;
  /** close a tab; asks first when its changes were not saved */
  close: (i: number) => void;
  isUnsaved: (i: number) => boolean;
  intent: RefObject<Intent | null>;
  find: Find | null;
  setFind: (f: Find | null | ((old: Find | null) => Find | null)) => void;
  /** pages shown light on dark, on screen only */
  night: boolean;
  setNight: (v: boolean) => void;
  save: () => Promise<File | undefined>;
  /** open a tool, first keeping any page changes that are still in the air */
  go: (slug: string, then?: string) => Promise<void>;
  /** the tool the visitor was on before a detour through a converter */
  wanted: string | null;
  /** page tools register how to keep their unsaved changes; false: it stopped, or the result has to be read first, so stay */
  pending: RefObject<(() => Promise<File | null | false>) | null>;
  /** true while a tool holds such changes */
  waiting: boolean;
  pick: () => void;
  toast: (text: string, action?: ToastState["action"]) => void;
  finder: boolean;
  setFinder: (v: boolean) => void;
}

export interface Find {
  query: string;
  hits: Hit[];
  at: number;
}

const Ctx = createContext<DeskValue | null>(null);

export function useDesk(): DeskValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDesk needs <Desk>");
  return v;
}

const SUFFIX: Record<string, string> = {
  compress: "smaller",
  encrypt: "protected",
  unlock: "unlocked",
  redact: "redacted",
  inspect: "clean",
  repair: "repaired",
};

export function saveName(file: File, edits: string[]): string {
  const base = baseName(file.name);
  if (!edits.length || file.name === NAMELESS) return file.name;
  const last = edits.at(-1)!;
  const word = last === "encrypt" || edits.every((e) => e === last) ? (SUFFIX[last] ?? "edited") : "edited";
  return ["images-to-pdf", "scan", "word-to-pdf", "excel-to-pdf", "csv-to-pdf", "create", "merge"].includes(last) ? `${base}.pdf` : `${base}-${word}.pdf`;
}

/** Steps that do not change how the pages look, so before/after would show nothing. */
const LOOKS_SAME = new Set(["encrypt", "inspect", "repair"]);

const EMPTY: Table = { docs: [], active: 0 };
const NIGHT = "pulp-night";

/** The file of a tab and every one Undo can bring back. */
const filesOf = (d: Doc): File[] => [d.file, ...d.past.flatMap((p) => ("docs" in p ? p.docs.flatMap(filesOf) : [p.file]))];

export function Desk({ children }: { children: ReactNode }) {
  const router = useRouter();
  const slug = usePathname().slice(1);
  const current = useMemo(() => TOOLS.find((t) => t.slug === slug), [slug]);

  const [table, setTable] = useState<Table>(EMPTY);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toastState, setToast] = useState<ToastState | null>(null);
  const [finder, setFinder] = useState(false);
  const [wanted, setWanted] = useState<string | null>(null);
  const [closing, setClosing] = useState<File | null>(null);
  const [find, setFind] = useState<Find | null>(null);
  const [night, setNightState] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const pending = useMemo<DeskValue["pending"]>(() => {
    let now: DeskValue["pending"]["current"] = null;
    return {
      get current() {
        return now;
      },
      set current(next) {
        now = next;
        setWaiting(next !== null);
      },
    };
  }, []);
  const intent = useRef<Intent | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const doc = table.docs[table.active] ?? null;
  const file = doc?.file ?? null;
  const files = useMemo(() => table.docs.map((d) => d.file), [table.docs]);
  const live = useRef({ table, file, slug, busy });
  live.current = { table, file, slug, busy };

  useEffect(() => {
    try { setNightState(localStorage.getItem(NIGHT) === "1"); } catch { /* storage is optional */ }
  }, []);
  const setNight = useCallback((v: boolean) => {
    setNightState(v);
    try { localStorage.setItem(NIGHT, v ? "1" : "0"); } catch { /* keep the setting in memory */ }
  }, []);
  useEffect(() => setFind(null), [file]);
  // words picked in one file are never handed to another
  useEffect(() => void (intent.current = null), [table.active, table.docs.length]);

  const toast = useCallback((text: string, action?: ToastState["action"]) => setToast({ id: Date.now(), text, action }), []);
  useEffect(() => {
    if (!toastState || toastState.stay || toastState.action?.stay) return;
    const t = setTimeout(() => setToast(null), toastState.action || toastState.text.length > 60 ? 8000 : 2600);
    return () => clearTimeout(t);
  }, [toastState]);

  const settle = useCallback(async () => {
    try {
      const kept = await pending.current?.();
      if (kept !== false) pending.current = null;
      return kept;
    } catch (e) {
      toast(explain(e));
      return false;
    }
  }, [pending, toast]);

  const open = useCallback(
    async (list: File[], from?: { x: number; y: number }) => {
      let files = list.filter((f) => f.size > 0);
      const heic = files.filter((f) => /\.hei[cf]$/i.test(f.name) || /hei[cf]$/.test(f.type));
      const failed: string[] = [];
      for (const [i, f] of heic.entries()) {
        setToast({ id: Date.now(), text: heic.length > 1 ? `Reading iPhone photo ${i + 1} of ${heic.length}` : "Reading the iPhone photo", stay: true });
        try {
          const { readable } = await import("@/lib/heic");
          const photo = await readable(f);
          files = files.map((x) => (x === f ? photo : x));
        } catch (e) {
          files = files.filter((x) => x !== f);
          failed.push(notLoaded(e) ? `Couldn’t open ${f.name}. ${explain(e)}` : `Couldn’t open ${f.name}. Save it as JPG and add that.`);
        }
      }
      if (heic.length) setToast(null);
      if (!files.length) {
        if (failed.length) toast(failed[0]);
        else if (list.length) toast(`${list[0].name} is empty`);
        return;
      }
      const first = live.current.table.docs.length === 0;
      const stay = (await settle()) === false || live.current.busy; // moving on would end the running job
      if (!stay) {
        setToast(null);
        setDone(null);
      }
      setTable((t) => ({ docs: [...t.docs, ...files.map((f) => ({ file: f, edits: [], past: [] }))], active: stay ? t.active : t.docs.length }));
      if (failed.length) toast(failed.length > 1 ? `${failed[0]} ${failed.length - 1} more did not open.` : failed[0]);
      if (!first) return;
      // sumi eats the first file while it is really being read
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      setArrival({ x: from?.x ?? innerWidth / 2, y: from?.y ?? innerHeight / 2, name: files[0].name });
      const reading = kindOf(files[0]) === "pdf" ? import("@/lib/doc").then((m) => m.getInfo(files[0])) : Promise.resolve();
      const { promise: chewed, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, calm ? 0 : 620);
      Promise.allSettled([reading, chewed]).then(() => setArrival(null));
    },
    [toast, settle]
  );

  const commit = useCallback<DeskValue["commit"]>((next, { edit, from, ...rest }) => {
    if (live.current.file !== file || live.current.slug !== slug) return;
    const before = file;
    if (edit === "create") draftSource = next;
    if (edit === "redact" && draftSource && filesOf(live.current.table.docs[live.current.table.active]).includes(draftSource)) forgetDraft();
    setTable((t) => {
      if (from) {
        // made out of several files: it takes their place, and undo brings them back
        const used = t.docs.filter((d) => from.includes(d.file));
        const made: Doc = { file: next, edits: [edit], past: used.length ? [{ docs: used, active: Math.max(0, used.indexOf(t.docs[t.active])) }] : [] };
        const at = used.length ? t.docs.indexOf(used[0]) : t.docs.length;
        const docs = t.docs.filter((d) => !used.includes(d));
        docs.splice(at, 0, made);
        return { docs, active: at };
      }
      return { ...t, docs: t.docs.map((d, i) => (i === t.active ? { ...d, file: next, edits: [...d.edits, edit], past: [...d.past, { file: d.file, edits: d.edits }] } : d)) };
    });
    setDone({ ...rest, before: from || !before || kindOf(before) !== "pdf" || LOOKS_SAME.has(edit) ? undefined : before });
    setToast(null);
  }, [file, slug]);

  const finish = useCallback((result: Done) => {
    if (live.current.file === file && live.current.slug === slug) setDone(result);
  }, [file, slug]);

  const undo = useCallback(() => {
    if (live.current.file && isMarked(live.current.file)) {
      toast("Black out the marked places or remove the marks before undoing an earlier edit.");
      return;
    }
    pending.current = null;
    intent.current = null;
    setTable((t) => {
      const d = t.docs[t.active];
      const last = d?.past.at(-1);
      if (!last) return t;
      const docs = [...t.docs];
      if ("docs" in last) {
        docs.splice(t.active, 1, ...last.docs);
        return { docs, active: t.active + last.active };
      }
      docs[t.active] = { ...d, ...last, past: d.past.slice(0, -1) };
      return { ...t, docs };
    });
    setDone(null);
  }, [pending, toast]);

  const shut = useCallback((f: File) => {
    pending.current = null;
    setTable((t) => {
      const i = t.docs.findIndex((d) => d.file === f);
      if (i < 0) return t;
      const docs = t.docs.filter((_, j) => j !== i);
      return { docs, active: Math.max(0, Math.min(docs.length - 1, i < t.active ? t.active - 1 : t.active)) };
    });
    setDone(null);
    setClosing(null);
  }, [pending]);
  const isUnsaved = (i: number) => {
    const d = table.docs[i];
    return !!d && ((d.edits.length > 0 && d.saved !== d.file) || (i === table.active && pending.current !== null) || isMarked(d.file));
  };
  const close = (i: number) => {
    const d = table.docs[i];
    if (isUnsaved(i)) {
      setTable((t) => ({ ...t, active: i })); // show what the question is about
      setClosing(d.file);
    } else shut(d.file);
  };

  const save = useCallback(async () => {
    const marked = live.current.file;
    const kept = await settle();
    if (kept === false) return;
    if ((marked && isMarked(marked)) || (live.current.file && isMarked(live.current.file))) {
      // marked, but Black out is not open to burn it in, as after the browser's Back
      setDone(null);
      toast("Not saved: the marked places are not black yet. Black them out, or take the marks off.");
      if (live.current.slug !== "redact") {
        moving(true);
        router.push("/redact");
      }
      return;
    }
    const { table: t, file: f, slug } = live.current;
    const out = kept ?? f;
    if (!out) return;
    const edits = t.docs[t.active].edits;
    const name = saveName(out, kept ? [...edits, slug] : edits);
    download(out, name, "application/pdf");
    setTable((old) => ({ ...old, docs: old.docs.map((d) => (d.file === out ? { ...d, saved: out } : d)) }));
    toast(`Saved ${name}`);
    return out;
  }, [router, toast, settle]);

  const go = useCallback(
    async (to: string, then?: string) => {
      setFinder(false);
      setWanted(then ?? null);
      // picked words wait while the file is unlocked; any other way on gives them up
      if (to !== "unlock" && to !== intent.current?.tool) intent.current = null;
      if (to === live.current.slug) {
        setDone(null);
        return;
      }
      if ((await settle()) === false) return;
      setDone(null);
      setToast(null);
      moving(true);
      router.push(`/${to}`);
    },
    [router, settle]
  );

  const setFiles = useCallback((next: File[]) => {
    const accepts = TOOLS.find((t) => t.slug === live.current.slug)?.accepts;
    const fits = (d?: Doc) => !!d && (!accepts || accepts.includes(kindOf(d.file)));
    setTable((t) => {
      const docs = next.map((f) => t.docs.find((d) => d.file === f) ?? { file: f, edits: [], past: [] });
      // the open file stays the open one; without it, one this tool can use
      const at = docs.findIndex((d) => d.file === t.docs[t.active]?.file);
      return { docs, active: at >= 0 ? at : fits(docs[t.active]) ? t.active : Math.max(0, docs.findIndex(fits)) };
    });
    setDone(null);
  }, []);
  const setActive = useCallback(async (active: number) => {
    if ((await settle()) === false) return;
    setTable((t) => ({ ...t, active }));
    setDone(null);
  }, [settle]);
  const pick = useCallback(() => input.current?.click(), []);
  const dismiss = useCallback(() => setDone(null), []);

  // a reload of this tab finds the files again, and so does a move that became one
  const asked = useRef(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    restoreKept()
      .then((was) => {
        if (!was?.docs.length) return;
        if (was.draft !== undefined && !draftSource) {
          const text = keptText();
          if (text && (!kept.has("create.text") || kept.get("create.text") === text)) {
            kept.set("create.text", text);
            draftSource = was.docs[was.draft]?.file;
          }
        }
        was.docs.forEach((d, i) => was.marks[i]?.forEach((list, k) => list.length && kept.set(marksOf(d.file)[k], list)));
        // a file opened in the meantime stays the open one
        setTable((t) => ({ docs: [...was.docs, ...t.docs], active: t.docs.length ? was.docs.length + t.active : was.active }));
      })
      .catch(() => {}) // unreadable copy: start empty
      .finally(() => setSettled(true));
  }, []);
  useEffect(() => moving(false), [slug]); // arrived; after the look above, which needs to know
  useEffect(() => {
    if (!settled) return; // the stored files are read first
    const store = () => {
      const source = draftSource;
      const draft = source && table.docs.findIndex((d) => filesOf(d).includes(source));
      const marks = table.docs.map((d) => marksOf(d.file).map((key) => (kept.get(key) as unknown[] | undefined) ?? []));
      void keep(table, marks, draft).catch(() => {}); // storage full or blocked: only the reload safety is lost
    };
    store();
    keepMarks = store;
    const t = setInterval(store, 60 * 60 * 1000);
    return () => clearInterval(t);
  }, [table, settled]);

  // what no tab and no Undo needs any more leaves the memory
  const held = useRef<File[]>([]);
  useEffect(() => {
    const now = table.docs.flatMap(filesOf);
    const gone = held.current.filter((f) => !now.includes(f));
    held.current = now;
    if (!gone.length) return;
    if (draftSource && gone.includes(draftSource)) forgetDraft();
    for (const [key, v] of kept) {
      // with the last file closed, the signature goes too: the next one here may be someone else
      if (gone.some((f) => key.endsWith(`.${fileId(f)}`)) || (!now.length && key.startsWith("sign."))) kept.delete(key);
      else if (Array.isArray(v)) kept.set(key, v.filter((x) => !gone.includes(x.file)));
    }
    void import("@/lib/doc").then((m) => gone.forEach(m.closeDoc)).catch(() => {}); // not loaded: nothing to close
  }, [table.docs]);

  // drop and paste work anywhere on any page
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      if (depth && --depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (has(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      void open([...e.dataTransfer.files], { x: e.clientX, y: e.clientY });
    };
    const paste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files.length) return;
      // a copied table cell brings a picture of itself along: in a text field the words are meant
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.clipboardData.types.includes("text/plain")) return;
      e.preventDefault();
      void open([...e.clipboardData.files]);
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    addEventListener("paste", paste);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
      removeEventListener("paste", paste);
    };
  }, [open]);

  // "/" or Cmd/Ctrl+K finds a tool from anywhere
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        setFinder(true);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // the service worker leads here when a page is not stored and there is no connection
  useEffect(() => {
    const missed = new URLSearchParams(location.search).get("offline");
    if (missed === null) return;
    history.replaceState(history.state, "", "/");
    toast(`No connection, so “${TOOLS.find((t) => t.slug === missed)?.name ?? "that page"}” could not be loaded. Try again when you are online.`);
  }, [toast]);

  // ?src=https://… or #src=https://… lets another subintern product (docshare) hand over a file.
  // The bytes come straight to this browser. After # the address does not reach pulp's own server.
  useEffect(() => {
    let stop: AbortController | undefined;
    const take = (initial = false) => {
      const address = new URL(location.href);
      const hash = new URLSearchParams(address.hash.slice(1)).get("src");
      const src = hash ?? (initial ? address.searchParams.get("src") : null);
      if (src === null) return;
      // Remove even a failed or rejected handoff before it can remain in history.
      address.searchParams.delete("src");
      if (hash !== null) address.hash = "";
      history.replaceState(history.state, "", address);
      stop?.abort();
      if (!src || !/^https:\/\//i.test(src)) return;
      const leaf = src.split(/[?#]/)[0].split("/").pop() || "file";
      let name = leaf;
      try { name = decodeURIComponent(leaf); } catch { /* a literal percent in a filename */ }
      name = name.replace(/[\\/]/g, "_");
      const { signal } = (stop = new AbortController());
      fetch(src, { signal, referrerPolicy: "no-referrer", cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          signal.throwIfAborted();
          await open([new File([blob], name, { type: blob.type })]);
        })
        .catch((e) => {
          if (e.name !== "AbortError") toast(`Couldn’t fetch ${name}. Download it and drop it here.`);
        });
    };
    let live = true;
    queueMicrotask(() => { if (live) take(true); }); // skip React’s discarded first mount
    // where pulp is open already, an address that differs only after # loads no page
    const again = () => take();
    addEventListener("hashchange", again);
    return () => {
      live = false;
      removeEventListener("hashchange", again);
      stop?.abort();
    };
  }, [open, toast]);

  // once the pages are on screen: the worker that edits PDFs, and every tool's page for when the connection drops
  const opened = files.length > 0 && !arrival;
  useEffect(() => {
    if (!opened) return;
    const t = setTimeout(() => {
      void import("@/lib/engine").then((m) => m.warmEngine()).catch(() => {}); // offline: the tool reports it if it matters
      for (const t of TOOLS) router.prefetch(`/${t.slug}`);
    }, 1200);
    return () => clearTimeout(t);
  }, [opened, router]);

  const edits = doc?.edits ?? [];
  const unsaved = !!doc && edits.length > 0 && doc.saved !== file;
  const anyUnsaved = table.docs.some((d) => d.edits.length > 0 && d.saved !== d.file);
  useEffect(() => {
    if (!files.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      // changes that wait on the page count too, also when Back led away from them
      const held = files.some((f) => [...kept].some(([key, v]) => Array.isArray(v) && v.length > 0 && (key.endsWith(`.${fileId(f)}`) || v.some((x) => x.file === f))));
      if (anyUnsaved || pending.current || held) e.preventDefault();
    };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [anyUnsaved, files, pending]);

  const value: DeskValue = {
    files, active: table.active, file, edits, done, canUndo: (doc?.past.length ?? 0) > 0, unsaved, isUnsaved, busy, setBusy, arrival, dragging, open,
    setFiles, setActive, commit, finish, dismiss, undo, close, save, go, wanted, pending, waiting, intent, find, setFind, night, setNight, pick, toast, finder, setFinder,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <input
        ref={input}
        type="file"
        accept={current?.accepts.includes("other") ? undefined : ACCEPT}
        multiple
        hidden
        data-pick
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          const at = document.activeElement?.getBoundingClientRect();
          if (files.length) void open(files, at ? { x: at.left + at.width / 2, y: at.top } : undefined);
        }}
      />
      {dragging && files.length > 0 && (
        <div className="veil">
          <Bot tint="yellow" size={96} />
          {current?.many ? "Drop to add it" : "Drop to open it"}
        </div>
      )}
      {closing && (
        <AskSave
          name={closing.name}
          onSave={async () => {
            setClosing(null); // progress and warnings are on the page behind the question
            const saved = await save();
            if (saved) shut(saved);
          }}
          onDrop={() => shut(closing)}
          onStay={() => setClosing(null)}
        />
      )}
      {toastState && (
        <div key={toastState.id} className="toast fade-in" role="status">
          <span>{toastState.text}</span>
          {toastState.action && (
            <button
              onClick={() => {
                toastState.action!.run();
                setToast(null);
              }}
            >
              {toastState.action.label}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}

function AskSave({ name, onSave, onDrop, onStay }: { name: string; onSave: () => void; onDrop: () => void; onStay: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="sheet-dialog ask" aria-labelledby="ask-title" onClose={onStay} onClick={(e) => e.target === e.currentTarget && ref.current!.close()}>
      <div className="grid gap-5 p-6">
        <h2 id="ask-title" className="text-balance font-display text-[22px] font-bold leading-tight">
          Save the changes to {name}?
        </h2>
        <div className="grid gap-2.5">
          <button className="btn-primary" onClick={onSave}>
            Save, then close
          </button>
          <button className="btn" onClick={onDrop}>
            Close without saving
          </button>
          <button className="btn" onClick={() => ref.current!.close()}>
            Keep it open
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Pages, page sizes, locks and text of a PDF; null while it is being read. */
export function useInfo(file: File | null): DocInfo | null {
  const { toast } = useDesk();
  const [state, setState] = useState<{ file: File; info: DocInfo } | null>(null);
  useEffect(() => {
    if (!file || kindOf(file) !== "pdf") return;
    let gone = false;
    import("@/lib/doc")
      .then((m) => m.getInfo(file))
      .then((info) => !gone && setState({ file, info }))
      .catch((e) => !gone && toast(explain(e), { label: "Reload", run: () => location.reload(), stay: true })); // pdf.js does not start again by itself
    return () => {
      gone = true;
    };
  }, [file, toast]);
  return state && state.file === file ? state.info : null;
}

const kept = new Map<string, unknown>();
// A finished draft belongs to the document it made. A later draft is independent.
let draftSource: File | undefined;
function forgetDraft() {
  draftSource = undefined;
  kept.delete("create.text");
  keepText("");
}
const marksOf = (file: File) => [marksKey(file), notesKey(file)];
/** Stores what is marked, for a reload; the desk sets it. */
let keepMarks = () => {};

/** Has places marked to be blacked out that are not black in the file yet. */
export const isMarked = (file: File) => waitsForBlack(kept, file);

/** Like useState, but a tool finds its settings again after undo or a detour. */
export function useKept<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const first = useRef(initial);
  const set = useCallback(
    (v: T | ((old: T) => T)) => {
      const old = kept.has(key) ? (kept.get(key) as T) : first.current;
      const next = typeof v === "function" ? (v as (old: T) => T)(old) : v;
      kept.set(key, next); // at once: the tool may be gone before it is drawn again
      if (key === "create.text" && draftSource && next !== old) {
        draftSource = undefined;
        keepMarks();
      }
      if (key.startsWith("redact.")) keepMarks();
      setValue(() => next);
    },
    [key]
  );
  return [value, set];
}
