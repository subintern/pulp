"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note } from "@/components/ui";
import { openDoc } from "@/lib/doc";
import { bytesOf, engine } from "@/lib/engine";

export function InspectTool() {
  return <Workspace slug="inspect">{(r) => <Inspect {...r} />}</Workspace>;
}

const isEmptyDate = (v: string) => v.startsWith("1970-01-01T00:00:00");

/** What stays in the file, so nobody takes it for gone. */
export async function staying(file: File): Promise<string> {
  try {
    const doc = await openDoc(file);
    const files = Object.values((await doc.getAttachments()) ?? {}).map((a) => (a as { filename: string }).filename);
    const names = new Set<string>();
    let comments = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      for (const a of await (await doc.getPage(n)).getAnnotations()) {
        if (a.file) files.push(a.file.filename);
        else if (!["Link", "Widget", "Popup"].includes(a.subtype) && (a.contentsObj?.str || a.titleObj?.str)) {
          comments++;
          if (a.titleObj?.str) names.add(a.titleObj.str);
        }
      }
    }
    return [
      comments && `${comments} ${comments === 1 ? "comment" : "comments"}${names.size ? ` by ${[...names].join(", ")}` : ""}`,
      files.length && `attached: ${[...new Set(files)].join(", ")}`,
      (await doc.getOutline())?.length && "bookmarks",
    ].filter(Boolean).join("; ");
  } catch {
    return "any comments, attached files and bookmarks";
  }
}

function Inspect({ file }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [found, setFound] = useState<[string, string][] | null>(null);
  const [failed, setFailed] = useState(false);
  const [stays, setStays] = useState("");
  useEffect(() => {
    const stop = new AbortController();
    bytesOf(file)
      .then((bytes) => engine("metadata", { bytes }, stop.signal))
      .then((m) => setFound(m.filter(([, v]) => v.trim() && !isEmptyDate(v))))
      .catch(() => !stop.signal.aborted && setFailed(true));
    void staying(file).then((s) => !stop.signal.aborted && setStays(s));
    return () => stop.abort();
  }, [file]);
  const run = () =>
    job.start(async (ctx) => {
      const bytes = await engine("op", { bytes: await bytesOf(file), opId: "stripMetadata", params: {} }, ctx.signal);
      const left = await staying(file);
      ctx.signal.throwIfAborted();
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "inspect", edit: "inspect", title: "Document properties removed", note: left && `Still in the PDF: ${left}.` });
    });
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Remove all of it" disabled={!found?.length} why={found ? "Nothing to remove." : undefined} onRun={run} />}>
      <PanelHead slug="inspect" />
      {failed && <Note>Couldn’t read the document properties. Try rebuilding the PDF first.</Note>}
      {found && found.length > 0 && (
        <dl className="grid gap-0 overflow-hidden rounded-2xl border border-border">
          {found.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[92px_1fr] gap-3 border-b border-border px-4 py-3 text-[14.5px] last:border-0">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">{/^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : v}</dd>
            </div>
          ))}
        </dl>
      )}
      {found?.length === 0 && <Note>This PDF carries no author, app or dates.</Note>}
      {stays && <Note>This tool does not remove: {stays}.</Note>}
    </Layout>
  );
}
