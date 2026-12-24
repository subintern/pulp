"use client";

import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Empty, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note } from "@/components/ui";
import { bytesOf, engine } from "@/lib/engine";

export function RepairTool() {
  return <Workspace slug="repair">{(r) => <Repair {...r} />}</Workspace>;
}

function Repair({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const run = () =>
    job.start(async (ctx) => {
      let out;
      try {
        out = await engine("repair", { bytes: await bytesOf(file) }, ctx.signal);
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        throw new Error("There is not enough left of this file to rebuild it. If you have another copy or the original, start from that.");
      }
      const { bytes, pages } = out;
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "repair", edit: "repair", title: `Rebuilt, ${pages} ${pages === 1 ? "page" : "pages"}` });
    });
  return (
    <Layout stage={info?.broken ? <Empty text="This PDF does not open." /> : info?.locked ? <Empty icon="lock" text="This PDF needs its password." /> : <Pages file={file} />} act={<Act job={job} label="Rebuild the file" disabled={info?.locked} why="Unlock it first." onRun={run} />}>
      <PanelHead slug="repair" />
      <Note>{info && !info.broken && !info.locked ? "This PDF opens fine here. Rebuild it if another app complains about it." : "Reads what is still there and writes a clean copy."}</Note>
    </Layout>
  );
}
