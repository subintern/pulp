"use client";

import { useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Field, Icon, Note, Switch } from "@/components/ui";
import { bytesOf, engine } from "@/lib/engine";
import { getInfo, markLocked } from "@/lib/doc";

export function EncryptTool() {
  return <Workspace slug="encrypt">{(r) => <Encrypt {...r} />}</Workspace>;
}

export function PasswordInput({ id, value, onChange, onEnter, autoFocus }: { id: string; value: string; onChange: (v: string) => void; onEnter?: () => void; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        className="field"
        style={{ paddingRight: 52 }}
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
      />
      <button type="button" className="icon-btn absolute right-0.5 top-px" aria-label={shown ? "Hide the password" : "Show the password"} onClick={() => setShown((s) => !s)}>
        <Icon name={shown ? "eye-off" : "eye"} size={19} />
      </button>
    </div>
  );
}

function Encrypt({ file }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [password, setPassword] = useState("");
  const [separate, setSeparate] = useState(false);
  const [owner, setOwner] = useState("");
  const run = () => {
    if (!password) return;
    void job.start(async (ctx) => {
      const bytes = await engine("encrypt", { bytes: await bytesOf(file), open: password, owner: separate ? owner : "" }, ctx.signal);
      const next = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      markLocked(next, await getInfo(file), password);
      desk.commit(next, { slug: "encrypt", edit: "encrypt", title: "Password added", note: "Send the password separately from the file. pulp can’t recover it." });
    });
  };
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Add the password" disabled={!password} onRun={run} />}>
      <PanelHead slug="encrypt" />
      <Field label="Password to open it">{(id) => <PasswordInput id={id} value={password} onChange={setPassword} onEnter={run} />}</Field>
      <Switch label="Separate owner password" checked={separate} onChange={setSeparate} />
      {separate && <Field label="Owner password">{(id) => <PasswordInput id={id} value={owner} onChange={setOwner} onEnter={run} />}</Field>}
      <Note>Works in every PDF reader. It uses 128-bit RC4, the older PDF standard: it keeps people out of the file, but not an expert with time. For that, use an AES tool.</Note>
    </Layout>
  );
}
