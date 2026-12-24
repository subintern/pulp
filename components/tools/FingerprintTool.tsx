"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { copyText, FileCard, Layout, PanelHead, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { kindOf } from "@/lib/files";

export function FingerprintTool() {
  return <Workspace slug="fingerprint">{({ file, info }) => <Fingerprint file={file} opens={kindOf(file) === "image" || (kindOf(file) === "pdf" && !info?.locked && !info?.broken)} />}</Workspace>;
}

async function hex(algorithm: string, bytes: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest(algorithm, bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function Fingerprint({ file, opens }: { file: File; opens: boolean }) {
  const { toast } = useDesk();
  const [prints, setPrints] = useState<[string, string][] | null>(null);
  const [check, setCheck] = useState("");
  const secure = typeof crypto !== "undefined" && !!crypto.subtle;
  useEffect(() => {
    if (!secure) return;
    let live = true;
    setPrints(null);
    void file.arrayBuffer().then(async (b) => {
      const all: [string, string][] = [["SHA-256", await hex("SHA-256", b)], ["SHA-1", await hex("SHA-1", b)]];
      if (live) setPrints(all);
    });
    return () => {
      live = false;
    };
  }, [file, secure]);
  const typed = check.trim().toLowerCase();
  const match = typed && prints?.some(([, v]) => v === typed);
  return (
    <Layout stage={opens ? <Pages file={file} /> : <FileCard file={file} />}>
      <PanelHead slug="fingerprint" />
      {!secure && <Note>Fingerprints need a secure page. Open pulp over https.</Note>}
      {prints?.map(([name, v]) => (
        <div key={name}>
          <div className="label items-center">
            {name}
            <button
              className="icon-btn -my-2"
              aria-label={`Copy ${name}`}
              onClick={async () => toast((await copyText(v)) ? `${name} copied` : "This browser blocked copying")}
            >
              <Icon name="copy" size={17} />
            </button>
          </div>
          <p className="field break-all py-3 font-mono text-[13px]">{v}</p>
        </div>
      ))}
      <p className="text-[14.5px] tabular-nums text-muted-foreground">{file.size.toLocaleString("en")} bytes</p>
      <div>
        <label className="label" htmlFor="fp-check">Compare with one you were given</label>
        <input id="fp-check" className="field font-mono !text-[14px]" value={check} onChange={(e) => setCheck(e.target.value)} autoComplete="off" spellCheck={false} />
        {typed && prints && <p role="status" className={`mt-2 text-[15px] font-semibold ${match ? "" : "text-destructive"}`}>{match ? "Same file." : "Different file, or a different kind of fingerprint."}</p>}
      </div>
    </Layout>
  );
}
