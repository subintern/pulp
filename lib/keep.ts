// Keeps the open files through a reload of the same tab, and nothing longer.
// They are stored on this device, encrypted with a key that only lives in the
// tab's sessionStorage: once the tab is closed the copy cannot be read, and the
// next visit deletes it.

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
  const opening = indexedDB.open("pulp-tabs", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("tabs", { keyPath: "id" });
  opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const db = opening.result;
    const request = use(db.transaction("tabs", mode).objectStore("tabs"));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.transaction!.oncomplete = () => db.close();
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

/** Header (names, types, sizes) as JSON, its length in front, then the files. */
export async function keep({ docs, active }: Kept): Promise<void> {
  const files = docs.map((d) => d.file);
  if (!available()) return;
  const own = await tab(files.length > 0);
  if (!own) return;
  if (!files.length || files.reduce((n, f) => n + f.size, 0) > LIMIT) {
    await store("readwrite", (s) => s.delete(own.id));
    return;
  }
  const head = new TextEncoder().encode(JSON.stringify({ active, docs: docs.map(({ file: f, edits }) => ({ name: f.name, type: f.type, size: f.size, edits })) }));
  const plain = await new Blob([new Uint32Array([head.length]), head, ...files]).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const row: Row = { id: own.id, at: Date.now(), iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, own.key, plain) };
  await store("readwrite", (s) => s.put(row));
}

export async function restoreKept(): Promise<Kept | null> {
  if (!available()) return null;
  const own = await tab(false);
  const rows = (await store("readonly", (s) => s.getAll())) as Row[];
  for (const r of rows) if (r.id !== own?.id && Date.now() - r.at > DAY) await store("readwrite", (s) => s.delete(r.id));
  const row = rows.find((r) => r.id === own?.id);
  if (!own || !row) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, own.key, row.data);
  const headLength = new Uint32Array(plain, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, headLength))) as { active: number; docs: { name: string; type: string; size: number; edits: string[] }[] };
  let at = 4 + headLength;
  const docs = head.docs.map(({ name, type, size, edits }) => {
    const file = new File([new Uint8Array(plain, at, size)], name, { type });
    at += size;
    return { file, edits };
  });
  return { docs, active: head.active };
}
