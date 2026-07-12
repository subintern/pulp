"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { formatSize } from "@/lib/pdf";

interface Print {
  name: string;
  size: number;
  sha256: string;
  sha1: string;
}

async function hex(algo: string, buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest(algo, buf);
  return Array.from(new Uint8Array(d))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function FingerprintTool() {
  const [print, setPrint] = useState<Print | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState("");

  const run = async (f: File) => {
    setBusy(true);
    setMsg("");
    setPrint(null);
    try {
      const buf = await f.arrayBuffer();
      const [sha256, sha1] = await Promise.all([hex("SHA-256", buf), hex("SHA-1", buf)]);
      setPrint({ name: f.name, size: f.size, sha256, sha1 });
    } catch (e) {
      setMsg(`failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const copy = (label: string, v: string) => {
    navigator.clipboard.writeText(v);
    setCopied(label);
    setTimeout(() => setCopied(""), 1200);
  };

  const row = (label: string, v: string, mono = true) => (
    <div className="border border-border bg-card p-3 text-xs space-y-1">
      <div className="flex items-center justify-between text-muted-foreground">
        <span>{label}</span>
        <button onClick={() => copy(label, v)} className="hover:text-accent">
          {copied === label ? "copied ✓" : "copy"}
        </button>
      </div>
      <div className={`break-all ${mono ? "font-mono" : ""}`}>{v}</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <Dropzone accept="*/*" label={busy ? "hashing…" : "drop any file to fingerprint"} onFiles={(fs) => fs[0] && run(fs[0])} />
      {print && (
        <div className="space-y-2">
          {row("file", print.name, false)}
          {row("size", `${formatSize(print.size)} (${print.size.toLocaleString()} bytes)`, false)}
          {row("SHA-256", print.sha256)}
          {row("SHA-1", print.sha1)}
        </div>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      <p className="text-xs text-muted-foreground">
        computes cryptographic hashes to verify a file hasn&rsquo;t changed or been tampered with. the file
        is read locally — nothing is uploaded.
      </p>
    </div>
  );
}
