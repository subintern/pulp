"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { copyText, FileCard, Layout, PanelHead, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import { kindOf, originals } from "@/lib/files";

export function FingerprintTool() {
  return <Workspace slug="fingerprint">{({ file, info }) => <Fingerprint file={file} opens={kindOf(file) === "image" || (kindOf(file) === "pdf" && !info?.locked && !info?.broken)} />}</Workspace>;
}

async function hex(algorithm: string, bytes: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest(algorithm, bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function Fingerprint({ file, opens }: { file: File; opens: boolean }) {
  const { toast } = useDesk();
  const [prints, setPrints] = useState<[string, string][] | null>(null);
  const [failed, setFailed] = useState(false);
  const [check, setCheck] = useState("");
  // an iPhone photo is shown as a JPG copy; the fingerprint belongs to the photo itself
  const source = originals.has(file) ? originals.get(file) : file;
  const secure = typeof crypto !== "undefined" && !!crypto.subtle;
  useEffect(() => {
    if (!secure || !source) return;
    let live = true;
    setPrints(null);
    setFailed(false);
    source
      .arrayBuffer()
      .then(async (b) => {
        const all: [string, string][] = [["SHA-256", await hex("SHA-256", b)], ["SHA-1", await hex("SHA-1", b)]];
        if (live) setPrints(all);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [source, secure]);
  const typed = check.trim().toLowerCase();
  // people paste a whole line: "sha256:9f86…", "9f86…  contract.pdf", or pairs with spaces
  const match = typed && prints?.some(([, v]) => new RegExp(`(?<![0-9a-f])${v.match(/../g)!.join("[\\s:-]*")}(?![0-9a-f])`).test(typed));
  return (
    <Layout stage={opens ? <Pages file={file} /> : <FileCard file={file} />}>
      <PanelHead slug="fingerprint" />
      {!secure && <Note>Fingerprints need a secure page. Open pulp over https.</Note>}
      {source === null && <Note>This is a JPG copy of an iPhone photo. Open the photo again to see its fingerprint.</Note>}
      {failed && <Note>This browser couldn’t read the file. It may be too big for this device.</Note>}
      {secure && source && !prints && !failed && <Note>Working…</Note>}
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
      <p className="text-[14.5px] tabular-nums text-muted-foreground">{source && source !== file && `${source.name}, `}{(source ?? file).size.toLocaleString("en")} bytes</p>
      <div>
        <label className="label" htmlFor="fp-check">Compare with one you were given</label>
        <input id="fp-check" className="field font-mono pointer-fine:!text-[14px]" value={check} onChange={(e) => setCheck(e.target.value)} autoComplete="off" spellCheck={false} />
        {typed && prints && <p role="status" className={`mt-2 text-[15px] font-semibold ${match ? "" : "text-destructive"}`}>{match ? "Same file." : "Different file, or a different kind of fingerprint."}</p>}
      </div>
    </Layout>
  );
}
