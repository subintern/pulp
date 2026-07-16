// In-memory handoff between tools — "continue in →" passes the result of one
// tool straight to the next without a download/re-upload round trip. Module
// state survives client-side navigation; a hard reload simply drops it (the
// user can still use the downloaded file).

let stash: File | null = null;

export function setHandoff(bytes: Uint8Array, name: string) {
  stash = new File([bytes as unknown as BlobPart], name, { type: "application/pdf" });
}

export function takeHandoff(): File | null {
  const s = stash;
  stash = null;
  return s;
}
