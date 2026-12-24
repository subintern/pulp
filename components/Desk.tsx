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
import { keep, restoreKept } from "@/lib/keep";
import { ACCEPT, baseName, kindOf, type DocInfo } from "@/lib/files";
import { TOOLS } from "@/lib/tools";

interface Snapshot {
  files: File[];
  active: number;
  /** what was done to get from the first file to this state */
  edits: string[];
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
}

interface Arrival {
  x: number;
  y: number;
  name: string;
}

interface ToastState {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

interface DeskValue extends Snapshot {
  file: File | null;
  done: Done | null;
  canUndo: boolean;
  unsaved: boolean;
  busy: boolean;
  setBusy: (v: boolean) => void;
  arrival: Arrival | null;
  dragging: boolean;
  /** put files on the desk; the tool decides whether they join or replace */
  open: (files: File[], from?: { x: number; y: number }) => Promise<void>;
  setFiles: (files: File[], active?: number) => void;
  setActive: (i: number) => void;
  /** a tool changed the document: this becomes the open file */
  commit: (file: File, done: Omit<Done, "before"> & { edit: string; all?: boolean }) => void;
  finish: (done: Done) => void;
  dismiss: () => void;
  undo: () => void;
  clear: () => void;
  save: () => Promise<void>;
  /** open a tool, first keeping any page changes that are still in the air */
  go: (slug: string, then?: string) => Promise<void>;
  /** the tool the visitor was on before a detour through a converter */
  wanted: string | null;
  /** page tools register how to keep their unsaved changes */
  pending: RefObject<(() => Promise<File | null>) | null>;
  pick: () => void;
  toast: (text: string, action?: ToastState["action"]) => void;
  finder: boolean;
  setFinder: (v: boolean) => void;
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
  if (!edits.length) return file.name;
  const last = edits.at(-1)!;
  const word = last === "encrypt" || edits.every((e) => e === last) ? (SUFFIX[last] ?? "edited") : "edited";
  return ["images-to-pdf", "scan", "word-to-pdf", "excel-to-pdf", "csv-to-pdf", "create", "merge"].includes(last) ? `${base}.pdf` : `${base}-${word}.pdf`;
}

/** Steps that do not change how the pages look, so before/after would show nothing. */
const LOOKS_SAME = new Set(["encrypt", "inspect", "repair"]);

const EMPTY: Snapshot = { files: [], active: 0, edits: [] };

export function Desk({ children }: { children: ReactNode }) {
  const router = useRouter();
  const slug = usePathname().slice(1);
  const current = useMemo(() => TOOLS.find((t) => t.slug === slug), [slug]);

  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toastState, setToast] = useState<ToastState | null>(null);
  const [finder, setFinder] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const pending = useRef<(() => Promise<File | null>) | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const file = snap.files[snap.active] ?? null;
  const live = useRef({ snap, past, done, file, slug, current });
  live.current = { snap, past, done, file, slug, current };

  const toast = useCallback((text: string, action?: ToastState["action"]) => setToast({ id: Date.now(), text, action }), []);
  useEffect(() => {
    if (!toastState) return;
    const t = setTimeout(() => setToast(null), toastState.action ? 8000 : 2600);
    return () => clearTimeout(t);
  }, [toastState]);

  const restore = useCallback((s: { snap: Snapshot; past: Snapshot[]; done: Done | null }) => {
    setSnap(s.snap);
    setPast(s.past);
    setDone(s.done);
    setToast(null);
  }, []);

  const open = useCallback(
    async (list: File[], from?: { x: number; y: number }) => {
      let files = list.filter((f) => f.size > 0);
      if (files.some((f) => /\.hei[cf]$/i.test(f.name) || /hei[cf]$/.test(f.type))) {
        toast("Reading the iPhone photo");
        try {
          const { readable } = await import("@/lib/heic");
          files = await Promise.all(files.map(readable));
          setToast(null);
        } catch {
          toast("Couldn’t open the iPhone photo. Save it as JPG and add that.");
          return;
        }
      }
      if (!files.length) {
        if (list.length) toast(`${list[0].name} is empty`);
        return;
      }
      const { snap: was, past: wasPast, done: wasDone, current: here } = live.current;
      const joins = here?.many && was.files.length > 0 && files.every((f) => here.accepts.includes(kindOf(f)));
      setDone(null);
      if (joins) {
        setSnap({ ...was, files: [...was.files, ...files] });
        return;
      }
      pending.current = null;
      setSnap({ files, active: 0, edits: [] });
      setPast([]);
      if (was.files.length) {
        toast(files.length > 1 ? `Opened ${files.length} files` : `Opened ${files[0].name}`, {
          label: "Undo",
          run: () => restore({ snap: was, past: wasPast, done: wasDone }),
        });
        return;
      }
      // sumi eats the first file while it is really being read
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      setArrival({ x: from?.x ?? innerWidth / 2, y: from?.y ?? innerHeight / 2, name: files[0].name });
      const reading = kindOf(files[0]) === "pdf" ? import("@/lib/doc").then((m) => m.getInfo(files[0])) : Promise.resolve();
      Promise.allSettled([reading, new Promise((r) => setTimeout(r, calm ? 0 : 620))]).then(() => setArrival(null));
    },
    [restore, toast]
  );

  const commit = useCallback<DeskValue["commit"]>((next, { edit, all, ...rest }) => {
    const { snap: was, file: before } = live.current;
    const edits = [...was.edits, edit];
    setPast((p) => [...p, was]);
    setSnap(all ? { files: [next], active: 0, edits } : { ...was, files: was.files.length ? was.files.map((f, i) => (i === was.active ? next : f)) : [next], edits });
    setDone({ ...rest, before: all || !before || kindOf(before) !== "pdf" || LOOKS_SAME.has(edit) ? undefined : before });
    setToast(null);
  }, []);

  const undo = useCallback(() => {
    const { past: stack } = live.current;
    const last = stack.at(-1);
    if (!last) return;
    pending.current = null;
    setSnap(last);
    setPast(stack.slice(0, -1));
    setDone(null);
  }, []);

  const clear = useCallback(() => {
    const was = { snap: live.current.snap, past: live.current.past, done: live.current.done };
    pending.current = null;
    setSnap(EMPTY);
    setPast([]);
    setDone(null);
    toast("Closed", { label: "Undo", run: () => restore(was) });
  }, [restore, toast]);

  const save = useCallback(async () => {
    const kept = await pending.current?.();
    pending.current = null;
    const { snap: s, file: f } = live.current;
    const out = kept ?? f;
    if (!out) return;
    const name = saveName(out, kept ? [...s.edits, "organize"] : s.edits);
    download(out, name, "application/pdf");
    setSaved(out);
    toast(`Saved ${name}`);
  }, [toast]);

  const go = useCallback(
    async (to: string, then?: string) => {
      setFinder(false);
      setWanted(then ?? null);
      if (to === live.current.slug) {
        setDone(null);
        return;
      }
      if (pending.current) {
        await pending.current();
        pending.current = null;
      }
      setDone(null);
      setToast(null);
      router.push(`/${to}`);
    },
    [router]
  );

  const setFiles = useCallback((files: File[], active?: number) => {
    setSnap((s) => ({ ...s, files, active: Math.min(active ?? s.active, Math.max(0, files.length - 1)) }));
    setDone(null);
  }, []);
  const setActive = useCallback((active: number) => {
    setSnap((s) => ({ ...s, active }));
    setDone(null);
  }, []);
  const pick = useCallback(() => input.current?.click(), []);
  const dismiss = useCallback(() => setDone(null), []);

  // a reload of this tab finds the files again
  const settled = useRef(false);
  useEffect(() => {
    restoreKept()
      .then((was) => {
        if (was && !live.current.snap.files.length) setSnap(was);
      })
      .catch(() => {}) // unreadable copy: start empty
      .finally(() => (settled.current = true));
  }, []);
  useEffect(() => {
    if (!settled.current && !snap.files.length) return;
    const t = setTimeout(() => keep(snap).catch(() => {}), 400); // storage full or blocked: only the reload safety is lost
    return () => clearTimeout(t);
  }, [snap]);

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

  // ?src=https://… lets another subintern product (docshare) hand over a file.
  // The bytes come straight to this browser.
  useEffect(() => {
    const src = new URLSearchParams(location.search).get("src");
    if (!src || !/^https:\/\//i.test(src)) return;
    const name = decodeURIComponent(src.split("?")[0].split("/").pop() || "file");
    const stop = new AbortController();
    fetch(src, { signal: stop.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        await open([new File([blob], name, { type: blob.type })]);
      })
      .catch((e) => {
        if (e.name !== "AbortError") toast(`Couldn’t fetch ${name}. Download it and drop it here.`);
      });
    return () => stop.abort();
  }, [open, toast]);

  // the worker that edits PDFs starts once the pages are on screen
  const opened = snap.files.length > 0 && !arrival;
  useEffect(() => {
    if (!opened) return;
    const t = setTimeout(() => void import("@/lib/engine").then((m) => m.warmEngine()).catch(() => {}), 1200); // offline: the tool reports it if it matters
    return () => clearTimeout(t);
  }, [opened]);

  const unsaved = snap.edits.length > 0 && saved !== file;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const value: DeskValue = {
    ...snap, file, done, canUndo: past.length > 0, unsaved, busy, setBusy, arrival, dragging, open, setFiles, setActive,
    commit, finish: setDone, dismiss, undo, clear, save, go, wanted, pending, pick, toast, finder, setFinder,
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
      {dragging && snap.files.length > 0 && (
        <div className="veil">
          <Bot tint="yellow" size={96} />
          {current?.many ? "Drop to add it" : "Drop to open it"}
        </div>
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

/** Pages, page sizes, locks and text of a PDF; null while it is being read. */
export function useInfo(file: File | null): DocInfo | null {
  const [state, setState] = useState<{ file: File; info: DocInfo } | null>(null);
  useEffect(() => {
    if (!file || kindOf(file) !== "pdf") return;
    let gone = false;
    import("@/lib/doc")
      .then((m) => m.getInfo(file))
      .then((info) => !gone && setState({ file, info }));
    return () => {
      gone = true;
    };
  }, [file]);
  return state && state.file === file ? state.info : null;
}

const kept = new Map<string, unknown>();

/** Like useState, but a tool finds its settings again after undo or a detour. */
export function useKept<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const set = useCallback(
    (v: T | ((old: T) => T)) =>
      setValue((old) => {
        const next = typeof v === "function" ? (v as (old: T) => T)(old) : v;
        kept.set(key, next);
        return next;
      }),
    [key]
  );
  return [value, set];
}
