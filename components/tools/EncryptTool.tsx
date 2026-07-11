"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf } from "@/lib/pdf";

export function EncryptTool() {
  const [file, setFile] = useState<File | null>(null);
  const [userPw, setUserPw] = useState("");
  const [ownerPw, setOwnerPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file || !userPw) return;
    setBusy(true);
    setMsg("");
    try {
      const { encryptPdf } = await import("@/lib/encrypt");
      const bytes = await encryptPdf(
        new Uint8Array(await file.arrayBuffer()),
        userPw,
        ownerPw || null
      );
      if (!bytes?.length) throw new Error("encryption produced an empty file");
      download(bytes, `${file.name.replace(/\.pdf$/i, "")}_encrypted.pdf`, "application/pdf");
      setMsg(`encrypted (${formatSize(bytes.length)}) — opening now requires the password ✓`);
    } catch (e) {
      setMsg(`encrypt failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label="add a PDF to password-protect"
        onFiles={(fs) => isPdf(fs[0]) && setFile(fs[0])}
      />
      {file && (
        <>
          <div className="space-y-3 max-w-sm">
            <label className="block text-xs">
              <span className="text-muted-foreground">open password (required)</span>
              <input
                type="password"
                value={userPw}
                onChange={(e) => setUserPw(e.target.value)}
                className="mt-1 w-full bg-card border border-border px-3 py-2 focus:border-accent outline-none"
              />
            </label>
            <label className="block text-xs">
              <span className="text-muted-foreground">owner password (optional)</span>
              <input
                type="password"
                value={ownerPw}
                onChange={(e) => setOwnerPw(e.target.value)}
                className="mt-1 w-full bg-card border border-border px-3 py-2 focus:border-accent outline-none"
              />
            </label>
          </div>
          <button
            onClick={run}
            disabled={!userPw || busy}
            className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
          >
            {busy ? "encrypting…" : "encrypt"}
          </button>
          <p className="text-xs text-muted-foreground max-w-md">
            uses the PDF standard security handler (revision 3, RC4-128) — enough to
            require a password on open in every mainstream viewer, but not modern
            AES; don&apos;t rely on it against a determined attacker.
          </p>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
