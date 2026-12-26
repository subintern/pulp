"use client";

import { useDesk, useKept } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Note, Switch } from "@/components/ui";
import { engine } from "@/lib/engine";
import { pagePictures } from "@/lib/raster";

export function InvertTool() {
  return <Workspace slug="invert">{({ file }) => <Invert file={file} />}</Workspace>;
}

/** Blend modes instead of canvas filters, which Safari does not have. */
function invert(canvas: HTMLCanvasElement, gray: boolean) {
  const g = canvas.getContext("2d")!;
  g.globalCompositeOperation = "difference";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (!gray) return;
  g.globalCompositeOperation = "saturation";
  g.fillStyle = "#808080";
  g.fillRect(0, 0, canvas.width, canvas.height);
}

function Invert({ file }: { file: File }) {
  const desk = useDesk();
  const job = useJob();
  const [gray, setGray] = useKept("invert.gray", false);
  const run = () =>
    job.start(async (ctx) => {
      const pages = await pagePictures(file, ctx, { scale: 2, quality: 0.92, label: "Swapping", paint: (c) => invert(c, gray) });
      const bytes = await engine("assemble", { pages }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "invert", edit: "invert", title: "Light and dark swapped" });
      desk.setNight(false); // the dark view would turn the new pages light again
    });
  return (
    <Layout stage={<div className={gray ? "look-invert-gray" : "look-invert"}><Pages file={file} /></div>} act={<Act job={job} label="Swap light and dark" onRun={run} />}>
      <PanelHead slug="invert" />
      <Switch label="Grey only" checked={gray} onChange={setGray} />
      <Note>The pages become pictures, so their text can’t be selected afterwards.</Note>
    </Layout>
  );
}
