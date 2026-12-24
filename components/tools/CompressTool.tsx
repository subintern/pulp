"use client";

import { useEffect } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Field, Picks, Segment } from "@/components/ui";
import { formatSize } from "@/lib/pdf";
import { COMPRESS_PRESETS } from "@/lib/ops";
import { bytesOf, primeCompressor, shrink, shrinkTo } from "@/lib/engine";
import { Say } from "@/lib/say";

export function CompressTool() {
  return <Workspace slug="compress">{({ file }) => <Compress file={file} />}</Workspace>;
}

function Compress({ file }: { file: File }) {
  const desk = useDesk();
  const job = useJob();
  const [mode, setMode] = useKept<"level" | "target">("compress.mode", "level");
  const [level, setLevel] = useKept<"light" | "medium" | "heavy">("compress.level", "medium");
  const [mb, setMb] = useKept("compress.mb", "1");
  const target = parseFloat(mb.replace(",", ".")) * 1024 * 1024;
  const validTarget = target > 0;

  // fetch the compressor while the visitor is still choosing
  useEffect(() => void primeCompressor().catch(() => {}), []);

  const run = () =>
    job.start(async (ctx) => {
      const input = await bytesOf(file);
      const out = mode === "level" ? await shrink(input, COMPRESS_PRESETS[level], ctx) : await shrinkTo(input, target, ctx);
      if (out.length >= file.size) {
        throw new Say(
          mode === "target" && file.size <= target
            ? `It is already ${formatSize(file.size)}, under your ${mb} MB.`
            : level === "heavy" || mode === "target"
              ? "This PDF is already as small as pulp can make it."
              : "This PDF is already packed tighter than that. Try “Smallest file”."
        );
      }
      const missed = mode === "target" && out.length > target;
      desk.commit(new File([out as BlobPart], file.name, { type: "application/pdf" }), {
        slug: "compress",
        edit: "compress",
        title: `${Math.round((1 - out.length / file.size) * 100)}% smaller`,
        sizes: [file.size, out.length],
        note: missed ? `This is the smallest pulp can make it, still over ${mb} MB. Splitting it in two would get you there.` : undefined,
      });
    });

  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Make it smaller" disabled={mode === "target" && !validTarget} why="Type a size in MB." onRun={run} />}>
      <PanelHead slug="compress" />
      <Segment
        label="Choose by"
        showLabel={false}
        value={mode}
        options={[
          { value: "level", label: "By quality" },
          { value: "target", label: "By size" },
        ]}
        onChange={setMode}
      />
      {mode === "level" ? (
        <Picks
          label="Quality"
          value={level}
          options={[
            { value: "light", title: "Best quality", hint: "For printing", aside: "300 dpi" },
            { value: "medium", title: "Balanced", hint: "For email and reading on screen", aside: "150 dpi" },
            { value: "heavy", title: "Smallest file", hint: "Pictures get softer", aside: "72 dpi" },
          ]}
          onChange={setLevel}
        />
      ) : (
        <>
          <Segment label="Has to fit in" value={mb} options={["1", "2", "5", "10"].map((v) => ({ value: v, label: `${v} MB` }))} onChange={setMb} />
          <Field label="Or another size, in MB">{(id) => <input id={id} className="field" inputMode="decimal" value={mb} onChange={(e) => setMb(e.target.value)} />}</Field>
        </>
      )}
    </Layout>
  );
}
