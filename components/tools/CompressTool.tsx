"use client";

import { useEffect, useState } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Field, Note, Picks, Segment } from "@/components/ui";
import { openDoc } from "@/lib/doc";
import { formatSize } from "@/lib/pdf";
import { COMPRESS_PRESETS } from "@/lib/ops";
import { bytesOf, primeCompressor, shrink, shrinkTo } from "@/lib/engine";
import { Say } from "@/lib/say";
import { isSigned } from "./EncryptTool";

export function CompressTool() {
  return <Workspace slug="compress">{(r) => <Compress {...r} />}</Workspace>;
}

/** What a smaller copy cannot keep, for the visitor to read before and after; empty when there is nothing. */
export async function losses(file: File): Promise<string> {
  let lost: string[];
  try {
    const doc = await openDoc(file);
    const fields = Object.values((await doc.getFieldObjects()) ?? {}).flat() as { type?: string }[];
    const signed = await isSigned(file);
    lost = [
      signed ? "its digital signature" : "",
      fields.some((f) => f.type && !(signed && f.type === "signature")) ? "its fillable form fields" : "",
      Object.keys((await doc.getAttachments()) ?? {}).length ? "its attached files" : "",
    ].filter(Boolean);
  } catch {
    lost = ["any digital signature", "fillable form fields", "attached files"];
  }
  return lost.length ? `The smaller copy loses ${new Intl.ListFormat("en-GB").format(lost)}.` : "";
}

function Compress({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [mode, setMode] = useKept<"level" | "target">("compress.mode", "level");
  const [level, setLevel] = useKept<"light" | "medium" | "heavy">("compress.level", "medium");
  const [mb, setMb] = useKept("compress.mb", "1");
  const target = Number(mb.replace(",", ".")) * 1024 * 1024;
  const validTarget = target > 0;

  // fetch the compressor while the visitor is still choosing
  useEffect(() => void primeCompressor().catch(() => {}), []);

  const [lost, setLost] = useState("");
  useEffect(() => {
    let gone = false;
    void losses(file).then((l) => !gone && setLost(l));
    return () => {
      gone = true;
    };
  }, [file]);

  const run = () =>
    job.start(async (ctx) => {
      const input = await bytesOf(file);
      const out = mode === "level" ? await shrink(input, COMPRESS_PRESETS[level], ctx) : await shrinkTo(input, target, ctx);
      const saved = 1 - out.length / file.size;
      // a rewrite that wins next to nothing is not worth it, unless it makes the file fit
      if (out.length >= file.size || (saved < 0.01 && !(mode === "target" && out.length <= target))) {
        throw new Say(
          mode === "target" && file.size <= target
            ? `It is already ${formatSize(file.size)}, under your ${mb} MB.`
            : mode === "target"
              ? "This PDF is already as small as pulp can make it."
              : level === "heavy"
                ? "This PDF is already packed tighter than that. “By size” can sometimes go further."
                : "This PDF is already packed tighter than that. Try “Smallest file”."
        );
      }
      const missed = mode === "target" && out.length > target;
      const parts = Math.ceil(out.length / target);
      const lose = await losses(file);
      ctx.signal.throwIfAborted();
      desk.commit(new File([out as BlobPart], file.name, { type: "application/pdf" }), {
        slug: "compress",
        edit: "compress",
        title: `${Math.min(99, Math.round(saved * 100)) || "Less than 1"}% smaller`,
        sizes: [file.size, out.length],
        note: [missed && `This is the smallest pulp can make it, still over ${mb} MB.${info && info.pages >= parts ? ` Splitting it into ${parts} or more parts could get you there.` : ""}`, lose].filter(Boolean).join(" ") || undefined,
      });
    });

  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Make it smaller" disabled={mode === "target" && !validTarget} why="Type just the number of MB, for example 0.5." onRun={run} />}>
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
      {lost && <Note>{lost}</Note>}
    </Layout>
  );
}
