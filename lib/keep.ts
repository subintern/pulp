// Encrypted reload snapshots. Browsers can copy sessionStorage into a duplicate
// tab or restore it with a closed tab, so only a reload may use an existing key,
// or a move to another tool that became a full page load.

import { originals } from "@/lib/files";

interface State {
  file: File;
  edits: string[];
}

export interface Kept {
  /** `past`: the PDF before pulp locked it, so its password can be taken off again; `saved`: the file as last saved */
  docs: (State & { past: State[]; saved?: File })[];
  active: number;
  marks: Marks;
  draft?: number;
}

/** What waits to be blacked out: for each file its lists. */
type Marks = unknown[][][];

/** The open files as the desk holds them, with the whole way back. */
interface Table {
  docs: (State & { past: (State | { docs: State[] })[]; saved?: File })[];
  active: number;
}

/** What the header says about a file; its bytes follow the header. */
interface Entry {
  name: string;
  type: string;
  size: number;
  edits: string[];
  copy?: boolean;
}

interface Row {
  id: string;
  at: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

/** What changes while the files stay the same. `at` says which row it belongs to. */
interface View {
  at: number;
  active: number;
  saved: boolean[];
  /** the same for the row of marks; 0: nothing is marked */
  marks?: number;
  /** Which document was made from the text still in the editor. */
  draft?: number;
}

const KEY = "pulp-tab";
const LIMIT = 200 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const MOVE = "pulp-move";
const VIEW = "pulp-view";
const TEXT = "pulp-text";

const available = () => typeof indexedDB !== "undefined" && typeof crypto !== "undefined" && !!crypto.subtle;

function store<T>(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const opening = indexedDB.open("pulp-tabs", 2);
  opening.onupgradeneeded = (event) => {
    const tabs = event.oldVersion ? opening.transaction!.objectStore("tabs") : opening.result.createObjectStore("tabs", { keyPath: "id" });
    tabs.createIndex("at", "at");
  };
  opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const db = opening.result;
    const tx = db.transaction("tabs", mode);
    const request = use(tx.objectStore("tabs"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    db.close();
  };
  return promise;
}

async function tab(create: boolean): Promise<{ id: string; key: CryptoKey } | null> {
  let raw = sessionStorage.getItem(KEY);
  if (!raw) {
    if (!create) return null;
    const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    raw = `${crypto.randomUUID()} ${secret}`;
    sessionStorage.setItem(KEY, raw);
  }
  const [id, secret] = raw.split(" ");
  const bytes = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0));
  return { id, key: await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]) };
}

let revision = 0;
let writing: Promise<void> = Promise.resolve();
let written: { at: number; files: File[] } = { at: 0, files: [] };
let marked = { at: 0, json: "" };

/** Marks change far more often than files, so they have a small row of their own. */
const marksRow = (id: string) => `${id} marks`;

async function sealed(id: string, at: number, key: CryptoKey, plain: BufferSource): Promise<Row> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { id, at, iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain) };
}
const opened = (row: Row, key: CryptoKey) => crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, key, row.data);

const total = (files: File[]) => files.reduce((n, f) => n + f.size, 0);
const entry = ({ file: f, edits }: State): Entry => ({ name: f.name, type: f.type, size: f.size, edits, copy: originals.has(f) });

/** Header (names, types, sizes) as JSON, its length in front, then the files. */
async function write({ docs }: Table): Promise<void> {
  const current = ++revision;
  const files = docs.map((d) => d.file);
  if (!files.length || total(files) > LIMIT) {
    const id = sessionStorage.getItem(KEY)?.split(" ")[0];
    sessionStorage.removeItem(KEY);
    if (id) await store("readwrite", (s) => s.delete(IDBKeyRange.bound(id, marksRow(id))));
    return;
  }
  // one at a time: each needs all files in memory twice
  const run = writing.then(async () => {
    if (current !== revision) return;
    const open = docs.map((d) => {
      const last = d.edits.at(-1) === "encrypt" ? d.past.at(-1) : undefined;
      return last && "file" in last ? last : undefined;
    });
    const roomy = total([...files, ...open.flatMap((o) => o?.file ?? [])]) <= LIMIT;
    const { passwordOf } = await import("@/lib/doc");
    if (current !== revision) return; // closing the last file removed its key
    const own = await tab(true);
    if (!own || current !== revision) return;
    const head = new TextEncoder().encode(JSON.stringify({
      docs: docs.map((d, i) => ({
        ...entry(d),
        password: d.edits.at(-1) === "encrypt" ? passwordOf(d.file) : undefined, // only one that was set here
        open: roomy && open[i] ? entry(open[i]) : undefined,
      })),
    }));
    const bytes = files.flatMap((f, i) => (roomy && open[i] ? [f, open[i].file] : [f]));
    const plain = await new Blob([new Uint32Array([head.length]), head, ...bytes]).arrayBuffer();
    if (current !== revision) return;
    const row = await sealed(own.id, written.at, own.key, plain);
    if (current === revision) await store("readwrite", (s) => s.put(row));
  });
  writing = run.catch(() => {});
  return run;
}

async function writeMarks(): Promise<void> {
  const { at, json } = marked;
  // after the files: they make the key
  const run = writing.then(async () => {
    const own = at === marked.at ? await tab(false) : null;
    if (!own) return;
    if (!at) return void (await store("readwrite", (s) => s.delete(marksRow(own.id))));
    const row = await sealed(marksRow(own.id), at, own.key, new TextEncoder().encode(json));
    if (at === marked.at) await store("readwrite", (s) => s.put(row));
  });
  writing = run.catch(() => {});
  return run;
}

/** Stores the files and marks when they changed, and again now and then: a row a day old counts as left behind. */
export async function keep(table: Table, marks: Marks, draft?: number): Promise<void> {
  if (!available()) return;
  const now = Date.now();
  const files = table.docs.map((d) => d.file);
  const same = files.length > 0 && files.length === written.files.length && files.every((f, i) => f === written.files[i]) && now - written.at < DAY / 4;
  if (!same) written = { at: Math.max(now, written.at + 1), files };
  const json = marks.flat(2).length ? JSON.stringify(marks) : "";
  const other = json !== marked.json || (!!json && !same);
  if (other) marked = { at: json ? Math.max(now, marked.at + 1) : 0, json };
  // at once: from here on a reload takes no older files or marks for these
  const view: View = { at: written.at, active: table.active, saved: table.docs.map((d) => d.saved === d.file), marks: marked.at, draft };
  sessionStorage.removeItem(VIEW);
  if (files.length) sessionStorage.setItem(VIEW, JSON.stringify(view));
  const mine = revision + 1;
  try {
    await Promise.all([same || write(table), other && writeMarks()]);
  } catch (e) {
    if (mine === revision) await write({ docs: [], active: 0 }); // an older state must not come back in its place
    throw e;
  }
}

/** Without a connection, or after an update, moving to another tool loads the whole page: that load finds the files too. */
export function moving(on: boolean) {
  try {
    if (on) sessionStorage.setItem(MOVE, String(Date.now()));
    else sessionStorage.removeItem(MOVE);
  } catch { /* storage is optional */ }
}

let again: boolean | undefined;
/** Did this page load go on with the same visit? A duplicated or reopened tab must not find what the first one held. */
function sameVisit(): boolean {
  if (again === undefined) {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const moved = Date.now() - Number(sessionStorage.getItem(MOVE)) < 10 * 60 * 1000;
    const dropped = !!(document as Document & { wasDiscarded?: boolean }).wasDiscarded; // the browser let a tab in the background go
    again = navigation?.type === "reload" || moved || dropped;
  }
  return again;
}

/** The text of "Write a new PDF", kept in the tab until it is closed. */
export function keepText(text: string) {
  try {
    if (text) sessionStorage.setItem(TEXT, text);
    else sessionStorage.removeItem(TEXT);
  } catch { /* storage is optional */ }
}

export function keptText(): string | null {
  try {
    return sameVisit() ? sessionStorage.getItem(TEXT) : null;
  } catch {
    return null; // storage is optional
  }
}

export async function restoreKept(): Promise<Kept | null> {
  if (!available()) return null;
  if (!sameVisit()) {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem(TEXT);
  }
  const own = await tab(false);
  const expired = await store("readonly", (s) => s.index("at").getAllKeys(IDBKeyRange.upperBound(Date.now() - DAY)));
  for (const id of expired) if (!own || (id !== own.id && id !== marksRow(own.id))) await store("readwrite", (s) => s.delete(id));
  if (!own) return null;
  const view = JSON.parse(sessionStorage.getItem(VIEW) ?? "null") as View | null;
  const row: Row | undefined = await store("readonly", (s) => s.get(own.id));
  const notes: Row | undefined = view?.marks ? await store("readonly", (s) => s.get(marksRow(own.id))) : undefined;
  // a file as it was before the last step, or without its marks, would show what is meant to be black
  if (!row || view?.at !== row.at || (view.marks && notes?.at !== view.marks)) return null;
  const plain = await opened(row, own.key);
  const headLength = new Uint32Array(plain, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, headLength))) as { docs: (Entry & { password?: string; open?: Entry })[] };
  let at = 4 + headLength;
  const take = ({ name, type, size, edits, copy }: Entry): State => {
    const file = new File([new Uint8Array(plain, at, size)], name, { type });
    at += size;
    if (copy) originals.set(file, null);
    return { file, edits };
  };
  const { setPassword } = await import("@/lib/doc");
  const docs = head.docs.map((d) => {
    const now = take(d);
    if (d.password) setPassword(now.file, d.password);
    return { ...now, past: d.open ? [take(d.open)] : [] };
  });
  marked = notes ? { at: notes.at, json: new TextDecoder().decode(await opened(notes, own.key)) } : { at: 0, json: "" };
  // stored already: a second reload right after this one must not meet a half-written copy
  written = { at: row.at, files: docs.map((d) => d.file) };
  return { docs: docs.map((d, i) => (view.saved[i] ? { ...d, saved: d.file } : d)), active: view.active, draft: view.draft, marks: marked.json ? JSON.parse(marked.json) : [] };
}
