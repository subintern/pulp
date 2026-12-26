// Encrypted reload snapshots. Browsers can copy sessionStorage into a duplicate
// tab or restore it with a closed tab, so only a reload may use an existing key,
// or a move to another tool that became a full page load.

import { originals } from "@/lib/files";

interface State {
  file: File;
  edits: string[];
}

export interface Kept {
  /** `past`: the PDF before pulp locked it, so its password can be taken off again */
  docs: (State & { past: State[] })[];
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

const KEY = "pulp-tab";
const LIMIT = 200 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const MOVE = "pulp-move";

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

const total = (files: File[]) => files.reduce((n, f) => n + f.size, 0);
const entry = ({ file: f, edits }: State): Entry => ({ name: f.name, type: f.type, size: f.size, edits, copy: originals.has(f) });

/** Header (names, types, sizes) as JSON, its length in front, then the files. */
export async function keep({ docs, active }: { docs: (State & { past: (State | { docs: State[] })[] })[]; active: number }): Promise<void> {
  const current = ++revision;
  if (!available()) return;
  const files = docs.map((d) => d.file);
  if (!files.length || total(files) > LIMIT) {
    const id = sessionStorage.getItem(KEY)?.split(" ")[0];
    sessionStorage.removeItem(KEY);
    if (id) await store("readwrite", (s) => s.delete(id));
    return;
  }
  const open = docs.map((d) => {
    const last = d.edits.at(-1) === "encrypt" ? d.past.at(-1) : undefined;
    return last && "file" in last ? last : undefined;
  });
  const roomy = total([...files, ...open.flatMap((o) => o?.file ?? [])]) <= LIMIT;
  const { passwordOf } = await import("@/lib/doc");
  const own = await tab(true);
  if (!own || current !== revision) return;
  const head = new TextEncoder().encode(JSON.stringify({
    active,
    docs: docs.map((d, i) => ({
      ...entry(d),
      password: d.edits.at(-1) === "encrypt" ? passwordOf(d.file) : undefined, // only one that was set here
      open: roomy && open[i] ? entry(open[i]) : undefined,
    })),
  }));
  const bytes = files.flatMap((f, i) => (roomy && open[i] ? [f, open[i].file] : [f]));
  const plain = await new Blob([new Uint32Array([head.length]), head, ...bytes]).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const row: Row = { id: own.id, at: Date.now(), iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, own.key, plain) };
  if (current === revision) await store("readwrite", (s) => s.put(row));
}

/** Without a connection, or after an update, moving to another tool loads the whole page: that load finds the files too. */
export function moving(on: boolean) {
  try {
    if (on) sessionStorage.setItem(MOVE, String(Date.now()));
    else sessionStorage.removeItem(MOVE);
  } catch { /* storage is optional */ }
}

export async function restoreKept(): Promise<Kept | null> {
  if (!available()) return null;
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const moved = Date.now() - Number(sessionStorage.getItem(MOVE)) < 10 * 60 * 1000;
  if (navigation?.type !== "reload" && !moved) sessionStorage.removeItem(KEY);
  const own = await tab(false);
  const expired = await store("readonly", (s) => s.index("at").getAllKeys(IDBKeyRange.upperBound(Date.now() - DAY)));
  for (const id of expired) if (id !== own?.id) await store("readwrite", (s) => s.delete(id));
  if (!own) return null;
  const row: Row | undefined = await store("readonly", (s) => s.get(own.id));
  if (!row) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, own.key, row.data);
  const headLength = new Uint32Array(plain, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, headLength))) as { active: number; docs: (Entry & { password?: string; open?: Entry })[] };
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
  return { docs, active: head.active };
}
