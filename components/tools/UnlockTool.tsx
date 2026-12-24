"use client";

import { useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Empty, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Field, Note } from "@/components/ui";
import { engine } from "@/lib/engine";
import { openDoc, setPassword } from "@/lib/doc";
import { pagePictures } from "@/lib/raster";
import { PasswordInput } from "./EncryptTool";

export function UnlockTool() {
  return <Workspace slug="unlock">{(r) => <Unlock {...r} />}</Workspace>;
}

function Unlock({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [password, setInput] = useState("");
  const needs = info?.locked ?? false;
  const free = info !== null && !info.locked && !info.restricted;

  const run = () => {
    if (!info || (needs && !password)) return;
    void job.start(async (ctx) => {
      if (needs) {
        setPassword(file, password);
        try {
          await openDoc(file);
        } catch (e) {
          throw (e as Error).name === "PasswordException" ? new Error("That is not the password. Check capitals and try again.") : e;
        }
      }
      const pages = await pagePictures(file, ctx, { scale: 2, quality: 0.95, label: "Unlocking" });
      const bytes = await engine("assemble", { pages }, ctx.signal);
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), {
        slug: "unlock",
        edit: "unlock",
        title: "It opens without a password now",
        note: "The pages are pictures in this copy, so the text can’t be selected.",
      });
    });
  };
  return (
    <Layout
      stage={needs ? <Empty icon="lock" text="This PDF needs its password." /> : <Pages file={file} />}
      act={<Act job={job} label={needs ? "Unlock" : "Make an open copy"} disabled={!info || free || (needs && !password)} why={free ? "This PDF has no password." : undefined} onRun={run} />}
    >
      <PanelHead slug="unlock" />
      {needs && <Field label="Password">{(id) => <PasswordInput id={id} value={password} onChange={setInput} onEnter={run} autoFocus />}</Field>}
      {info?.restricted && <Note>You can read this PDF, but editing is switched off. The copy has no limits.</Note>}
      {!free && <Note>The copy is made of pictures of the pages, so its text can’t be selected.</Note>}
    </Layout>
  );
}
