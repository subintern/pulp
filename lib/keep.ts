// Encrypted reload snapshots. Browsers can copy sessionStorage into a duplicate
// tab or restore it with a closed tab, so only a reload may use an existing key.

import { originals } from "@/lib/files";

export interface Kept {
  docs: { file: File; edits: string[] }[];
  active: number;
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

/** Header (names, types, sizes) as JSON, its length in front, then the files. */
export async function keep({ docs, active }: Kept): Promise<void> {
  const current = ++revision;
  if (!available()) return;
  const files = docs.map((d) => d.file);
  if (!files.length || files.reduce((n, f) => n + f.size, 0) > LIMIT) {
    const id = sessionStorage.getItem(KEY)?.split(" ")[0];
    sessionStorage.removeItem(KEY);
    if (id) await store("readwrite", (s) => s.delete(id));
    return;
  }
  const own = await tab(true);
  if (!own || current !== revision) return;
  const head = new TextEncoder().encode(JSON.stringify({ active, docs: docs.map(({ file: f, edits }) => ({ name: f.name, type: f.type, size: f.size, edits, copy: originals.has(f) })) }));
  const plain = await new Blob([new Uint32Array([head.length]), head, ...files]).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const row: Row = { id: own.id, at: Date.now(), iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, own.key, plain) };
  if (current === revision) await store("readwrite", (s) => s.put(row));
}

export async function restoreKept(): Promise<Kept | null> {
  if (!available()) return null;
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type !== "reload") sessionStorage.removeItem(KEY);
  const own = await tab(false);
  const expired = await store("readonly", (s) => s.index("at").getAllKeys(IDBKeyRange.upperBound(Date.now() - DAY)));
  for (const id of expired) if (id !== own?.id) await store("readwrite", (s) => s.delete(id));
  if (!own) return null;
  const row: Row | undefined = await store("readonly", (s) => s.get(own.id));
  if (!row) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, own.key, row.data);
  const headLength = new Uint32Array(plain, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, headLength))) as { active: number; docs: { name: string; type: string; size: number; edits: string[]; copy?: boolean }[] };
  let at = 4 + headLength;
  const docs = head.docs.map(({ name, type, size, edits, copy }) => {
    const file = new File([new Uint8Array(plain, at, size)], name, { type });
    at += size;
    if (copy) originals.set(file, null);
    return { file, edits };
  });
  return { docs, active: head.active };
}
