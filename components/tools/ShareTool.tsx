"use client";

// Browser to browser over WebRTC. The two codes carry only the connection
// details, and people pass them along themselves: there is no server for files.

import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { useEffect, useRef, useState } from "react";
import { saveName, useDesk } from "@/components/Desk";
import { Drop } from "@/components/Drop";
import { Empty, Pages } from "@/components/Pages";
import { copyText, FileCard, Layout, OpenWorkspace, PanelHead } from "@/components/Workspace";
import { Field, Icon, Note, Segment } from "@/components/ui";
import { kindOf } from "@/lib/files";

const b64 = (u8: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
const encode = (obj: unknown) => b64(deflateSync(strToU8(JSON.stringify(obj))));
/** The code the other side made, or null when it is anything else. */
const decode = (code: string, type: RTCSdpType): RTCSessionDescriptionInit | null => {
  try {
    const made = JSON.parse(strFromU8(inflateSync(unb64(code))));
    return made?.type === type ? made : null;
  } catch {
    return null;
  }
};

const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
const CHUNK = 16 * 1024;

// wait until all ICE candidates are gathered (non-trickle), with a safety timeout
function waitIce(pc: RTCPeerConnection): Promise<void> {
  return new Promise((res) => {
    if (pc.iceGatheringState === "complete") return res();
    const check = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", check);
        res();
      }
    };
    pc.addEventListener("icegatheringstatechange", check);
    setTimeout(res, 2500);
  });
}

type Role = "send" | "receive";

export function ShareTool() {
  return <OpenWorkspace slug="share">{(file) => <Share file={file} />}</OpenWorkspace>;
}

function Share({ file }: { file: File | null }) {
  const desk = useDesk();
  // under the name Save would give it, so a blacked-out copy is not taken for the original
  const name = file ? saveName(file, desk.edits) : "";
  const [role, setRole] = useState<Role>("send");
  const [myCode, setMyCode] = useState(""); // offer (send) or answer (receive)
  const [theirCode, setTheirCode] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);

  const reset = () => {
    pcRef.current?.close();
    pcRef.current = null;
    dcRef.current = null;
    setMyCode("");
    setTheirCode("");
    setStatus("");
    setProgress(0);
  };


  // ── SENDER ────────────────────────────────────────────────────────────────
  const createInvite = async () => {
    if (!file) return;
    reset();
    setStatus("Making the invite");
    const pc = new RTCPeerConnection(ICE);
    pcRef.current = pc;
    const dc = pc.createDataChannel("pulp");
    dc.binaryType = "arraybuffer";
    dcRef.current = dc;
    dc.onopen = () => sendFile(dc, file);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") setStatus("The devices could not connect. Make new codes and try again, or put both on the same Wi-Fi.");
    };
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    setMyCode(encode(pc.localDescription));
    setStatus("");
  };

  const acceptReply = async () => {
    const pc = pcRef.current;
    if (!pc || !theirCode.trim()) return;
    const wrong = "That is not the reply code. Copy the whole code the other person sent back and paste it again.";
    // our own invite would be accepted here and end the invite
    const reply = decode(theirCode, "answer");
    if (!reply) return setStatus(wrong);
    try {
      setStatus("Connecting");
      await pc.setRemoteDescription(reply);
    } catch {
      setStatus(wrong);
    }
  };

  const sendFile = async (dc: RTCDataChannel, f: File) => {
    setStatus(`Sending ${name}`);
    dc.send(JSON.stringify({ meta: { name, size: f.size, type: f.type || "application/octet-stream" } }));
    const buf = new Uint8Array(await f.arrayBuffer());
    dc.bufferedAmountLowThreshold = 1 << 20;
    for (let off = 0; off < buf.length; off += CHUNK) {
      if (dc.bufferedAmount > 8 << 20) {
        await new Promise<void>((r) => {
          const h = () => {
            dc.removeEventListener("bufferedamountlow", h);
            r();
          };
          dc.addEventListener("bufferedamountlow", h);
        });
      }
      dc.send(buf.subarray(off, off + CHUNK));
      setProgress(Math.min(1, (off + CHUNK) / buf.length));
    }
    dc.send(JSON.stringify({ done: true }));
    setStatus(`Sent ${name}`);
  };

  // ── RECEIVER ──────────────────────────────────────────────────────────────
  const generateReply = async () => {
    if (!theirCode.trim()) return;
    const wrong = "That is not an invite code. Copy the whole code and paste it again.";
    const offer = decode(theirCode, "offer");
    if (!offer) return setStatus(wrong);
    reset();
    setStatus("Making the reply");
    const pc = new RTCPeerConnection(ICE);
    pcRef.current = pc;
    let received: Uint8Array[] = [];
    let got = 0;
    let meta: { name: string; size: number; type: string } | null = null;
    pc.ondatachannel = (e) => {
      const dc = e.channel;
      dc.binaryType = "arraybuffer";
      dcRef.current = dc;
      dc.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          const m = JSON.parse(ev.data);
          if (m.meta) {
            meta = m.meta;
            received = [];
            got = 0;
            setStatus(`Receiving ${meta!.name}`);
          } else if (m.done && meta) {
            desk.finish({
              slug: "share",
              title: "It arrived",
              note: "Press Save to keep it: pulp does not keep a copy.",
              output: new File(received as unknown as BlobPart[], meta.name, { type: meta.type }),
            });
          }
        } else {
          const chunk = new Uint8Array(ev.data as ArrayBuffer);
          received.push(chunk);
          got += chunk.length;
          if (meta) setProgress(Math.min(1, got / meta.size));
        }
      };
    };
    try {
      await pc.setRemoteDescription(offer);
    } catch {
      setStatus(wrong);
      return;
    }
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIce(pc);
    setMyCode(encode(pc.localDescription));
    setStatus("");
  };


  useEffect(() => () => pcRef.current?.close(), []);

  const codeBox = (label: string, value: string) => (
    <Field label={label}>
      {(id) => (
        <>
          <textarea id={id} readOnly value={value} rows={3} className="field resize-none break-all font-mono !text-[12px]" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn mt-2 w-full" onClick={async () => desk.toast((await copyText(value)) ? "Code copied" : "Select the code and copy it yourself: this browser blocked it")}>
            <Icon name="copy" size={17} /> Copy the code
          </button>
        </>
      )}
    </Field>
  );
  const pasteBox = (label: string) => (
    <Field label={label}>
      {(id) => <textarea id={id} value={theirCode} onChange={(e) => setTheirCode(e.target.value)} rows={3} className="field resize-none break-all font-mono !text-[12px]" />}
    </Field>
  );
  const main = (label: string, onClick: () => void, disabled = false) => (
    <div className="act">
      <button className="btn-primary" data-main onClick={onClick} disabled={disabled}>
        {label}
      </button>
    </div>
  );

  const stage =
    role === "receive" ? (
      <Empty text="The file shows up here when it arrives." />
    ) : !file ? (
      <div className="p-4"><Drop title="Choose what to send" level={2} /></div>
    ) : kindOf(file) === "pdf" || kindOf(file) === "image" ? (
      <Pages file={file} />
    ) : (
      <FileCard file={file} />
    );
  const act =
    role === "send"
      ? !file
        ? undefined
        : myCode
          ? main("Connect and send", () => void acceptReply(), !theirCode.trim())
          : main("Make an invite code", () => void createInvite())
      : myCode
        ? undefined
        : main("Make the reply code", () => void generateReply(), !theirCode.trim());

  return (
    <Layout stage={stage} act={act}>
      <PanelHead slug="share" />
      <Segment
        label="Direction"
        showLabel={false}
        value={role}
        options={[
          { value: "send", label: "Send" },
          { value: "receive", label: "Receive" },
        ]}
        onChange={(r) => {
          setRole(r);
          reset();
        }}
      />
      {(status || progress > 0) && (
        <div role="status" className="grid gap-2 text-[15px] font-medium">
          {status}
          {progress > 0 && progress < 1 && (
            <div className="h-2.5 overflow-hidden rounded-full bg-secondary">
              <div className="h-full rounded-full transition-[width]" style={{ width: `${progress * 100}%`, background: "var(--tint-rose)" }} />
            </div>
          )}
        </div>
      )}
      {role === "send" && file && <Note>{desk.files.length > 1 ? `This sends only ${name}. Each other file needs its own two codes.` : `This sends ${name}.`}</Note>}
      {role === "send" ? (
        myCode ? (
          <>
            {codeBox("1. Send this code to the other person", myCode)}
            {pasteBox("2. Paste the reply they send back")}
          </>
        ) : (
          <Note>Open pulp on the other device, choose Receive, and swap two codes by chat. Keep both pages open until it has arrived.</Note>
        )
      ) : (
        <>
          {pasteBox("1. Paste the invite code")}
          {myCode && codeBox("2. Send this reply back", myCode)}
        </>
      )}
      <Note>The file goes from one device to the other, encrypted. Google’s public address service helps them find each other and never sees the file.</Note>
    </Layout>
  );
}
