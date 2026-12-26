"use client";

import { useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Field, Note } from "@/components/ui";
import { engine } from "@/lib/engine";
import { Say } from "@/lib/say";
import { getInfo, unlockDoc } from "@/lib/doc";
import { pagePictures } from "@/lib/raster";
import { tool } from "@/lib/tools";
import { PasswordInput } from "./EncryptTool";

export function UnlockTool() {
  return <Workspace slug="unlock">{(r) => <Unlock {...r} />}</Workspace>;
}

function Unlock({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [password, setInput] = useState("");
  const ours = desk.canUndo && desk.edits.at(-1) === "encrypt";
  const needs = info?.locked ?? false;
  // a tool that only reads sent the visitor here: with the password it reads the file itself, no copy needed
  const reader = needs && desk.wanted && tool(desk.wanted).opensLocked ? desk.wanted : null;
  const free = info !== null && !info.locked && !info.restricted;

  const run = () => {
    if (!info || (needs && !password)) return;
    void job.start(async (ctx) => {
      if (needs && !(await unlockDoc(file, password))) throw new Say("That is not the password. Check capitals and try again.");
      ctx.signal.throwIfAborted();
      if (reader) return desk.go(reader);
      const { hasText } = await getInfo(file);
      const pages = await pagePictures(file, ctx, { scale: 2, quality: 0.95, label: "Unlocking" });
      const bytes = await engine("assemble", { pages }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), {
        slug: "unlock",
        edit: "unlock",
        title: "It opens without a password now",
        note: `The pages are pictures in this copy, so the text can’t be selected.${hasText ? " To get the text as Word, Excel or plain text, press Undo first and use the PDF itself." : ""}`,
      });
    });
  };
  return (
    <Layout
      stage={<Pages file={file} />}
      act={ours ? <Act job={job} label="Take the password off" onRun={desk.undo} /> : <Act job={job} label={needs ? "Unlock" : "Make an open copy"} disabled={!info || free || (needs && !password)} why={free ? "This PDF has no password." : undefined} onRun={run} />}
    >
      <PanelHead slug="unlock" />
      {needs && <Field label="Password">{(id) => <PasswordInput id={id} value={password} onChange={setInput} onEnter={run} autoFocus />}</Field>}
      {ours && <Note>You added this password here, so pulp still has the PDF without it.</Note>}
      {!ours && info?.restricted && <Note>You can read this PDF, but it is protected against changes. The copy is not.</Note>}
      {!ours && !free && !reader && <Note>The copy is made of pictures of the pages, so its text can’t be selected.</Note>}
    </Layout>
  );
}
