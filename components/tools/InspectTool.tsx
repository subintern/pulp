"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note } from "@/components/ui";
import { bytesOf, engine } from "@/lib/engine";

export function InspectTool() {
  return <Workspace slug="inspect">{(r) => <Inspect {...r} />}</Workspace>;
}

const isEmptyDate = (v: string) => v.startsWith("1970-01-01T00:00:00");

function Inspect({ file }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [found, setFound] = useState<[string, string][] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    bytesOf(file)
      .then((bytes) => engine("metadata", { bytes }, stop.signal))
      .then((m) => setFound(m.filter(([, v]) => v.trim() && !isEmptyDate(v))))
      .catch(() => !stop.signal.aborted && setFailed(true));
    return () => stop.abort();
  }, [file]);
  const run = () =>
    job.start(async (ctx) => {
      const bytes = await engine("op", { bytes: await bytesOf(file), opId: "stripMetadata", params: {} }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "inspect", edit: "inspect", title: "Document properties removed" });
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
    </Layout>
  );
}
