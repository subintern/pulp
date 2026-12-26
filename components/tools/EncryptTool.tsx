"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/Desk";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Field, Icon, Note, Switch } from "@/components/ui";
import { bytesOf, engine } from "@/lib/engine";
import { markLocked, openDoc } from "@/lib/doc";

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
        autoCorrect="off"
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

/** Whether the PDF carries a certificate signature. Those cover the exact bytes, so a rewrite breaks them. */
export async function isSigned(file: File): Promise<boolean> {
  const mark = "/ByteRange", step = 4 * 1024 * 1024;
  const latin = new TextDecoder("latin1");
  for (let at = 0; at < file.size; at += step) {
    if (latin.decode(await file.slice(at, at + step + mark.length).arrayBuffer()).includes(mark)) return true;
  }
  return false;
}

export function SignedNote({ file }: { file: File }) {
  const [signed, setSigned] = useState(false);
  useEffect(() => {
    let gone = false;
    void isSigned(file).then((s) => !gone && setSigned(s));
    return () => {
      gone = true;
    };
  }, [file]);
  return signed && <Note>This PDF is digitally signed. Any change breaks that signature.</Note>;
}

function Encrypt({ file, info }: Ready) {
  const desk = useDesk();
  const job = useJob();
  const [password, setPassword] = useState("");
  const [separate, setSeparate] = useState(false);
  const [owner, setOwner] = useState("");
  const invalid = [password, ...(separate ? [owner] : [])].some((s) => s.length > 32 || /[^ -~]/.test(s));
  const disabled = !info || !password || invalid || (separate && !owner);
  const run = () => {
    if (disabled || !info) return;
    void job.start(async (ctx) => {
      const bytes = await engine("encrypt", { bytes: await bytesOf(file), open: password, owner: separate ? owner : "" }, ctx.signal);
      const next = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      markLocked(next, info, password);
      await openDoc(next);
      ctx.signal.throwIfAborted();
      desk.commit(next, { slug: "encrypt", edit: "encrypt", title: "Password added", note: "Send the password separately from the file. pulp can’t recover it." });
    });
  };
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label="Add the password" disabled={disabled} why={invalid ? "Use up to 32 English letters, digits, spaces or keyboard symbols per password." : undefined} onRun={run} />}>
      <PanelHead slug="encrypt" />
      <Field label="Password to open it">{(id) => <PasswordInput id={id} value={password} onChange={setPassword} onEnter={run} />}</Field>
      <Switch label="Separate owner password" checked={separate} onChange={setSeparate} />
      {separate && <Field label="Owner password">{(id) => <PasswordInput id={id} value={owner} onChange={setOwner} onEnter={run} />}</Field>}
      {separate && <Note>Both passwords open the file. Neither stops anyone from printing, copying or changing it.</Note>}
      <SignedNote file={file} />
      <Note>This uses the older 128-bit RC4 standard. For sensitive documents, use a PDF tool with AES encryption.</Note>
    </Layout>
  );
}
