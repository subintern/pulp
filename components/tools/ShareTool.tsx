"use client";

// Browser to browser over WebRTC. The two codes carry only the connection
// details, and people pass them along themselves: there is no server for files.

import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { useCallback, useEffect, useRef, useState } from "react";
import { saveName, useDesk } from "@/components/Desk";
import { Drop } from "@/components/Drop";
import { Empty, Pages } from "@/components/Pages";
import { Act, copyText, FileCard, Layout, OpenWorkspace, PanelHead, useJob } from "@/components/Workspace";
import { Field, Icon, Note, Segment } from "@/components/ui";
import type { JobContext } from "@/lib/engine";
import { kindOf } from "@/lib/files";
import { Say } from "@/lib/say";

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
  const job = useJob();
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);

  const end = () => {
    pcRef.current?.close();
    pcRef.current = null;
    dcRef.current = null;
    setMyCode("");
    setTheirCode("");
    setStatus("");
  };
  useEffect(() => () => pcRef.current?.close(), []);

  // codes and transfer live only as long as this page: leaving waits for Cancel
  const { setBusy, pending, toast } = desk;
  const running = job.running;
  const live = running || !!myCode;
  const stay = useCallback(() => toast("Press Cancel first: leaving ends the connection and its codes"), [toast]);
  useEffect(() => {
    if (!live) return;
    // again whenever a job ends, because that frees the desk
    setBusy(true);
    pending.current = async () => {
      stay();
      return false;
    };
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => {
      setBusy(false);
      pending.current = null;
      removeEventListener("beforeunload", warn);
    };
  }, [live, running, setBusy, pending, stay]);

  // ── SENDER ────────────────────────────────────────────────────────────────
  const createInvite = () => {
    setStatus("");
    return job.start(async ({ signal, progress }) => {
      progress("Making the invite code");
      signal.addEventListener("abort", end);
      const pc = new RTCPeerConnection(ICE);
      pcRef.current = pc;
      const dc = pc.createDataChannel("pulp");
      dc.binaryType = "arraybuffer";
      dcRef.current = dc;
      await pc.setLocalDescription(await pc.createOffer());
      await waitIce(pc);
      signal.throwIfAborted();
      setMyCode(encode(pc.localDescription));
    });
  };

  const connectAndSend = () =>
    job.start(async ({ signal, progress }) => {
      const pc = pcRef.current;
      const dc = dcRef.current;
      if (!file || !pc || !dc) return;
      const wrong = "That is not the reply code. Copy the whole code the other person sent back and paste it again.";
      // our own invite would be accepted here and end the invite
      const reply = decode(theirCode, "answer");
      if (!reply) throw new Say(wrong);
      progress("Connecting");
      signal.addEventListener("abort", end);
      await pc.setRemoteDescription(reply).catch(() => {
        throw new Say(wrong);
      });
      const { promise: confirmed, resolve, reject } = Promise.withResolvers<void>();
      let open = false;
      const lost = () =>
        reject(
          new Say(
            open
              ? "The connection broke, and the other device did not confirm that it has the whole file. Make new codes and send it again."
              : "The devices could not connect. Make new codes and swap them within a minute or so, or put both on the same Wi-Fi."
          )
        );
      pc.onconnectionstatechange = () => pc.connectionState === "failed" && lost();
      dc.onclose = lost;
      // the other side speaks once, when it holds every byte
      dc.onmessage = () => resolve();
      dc.onopen = () => {
        open = true;
        sendFile(dc, file, progress).catch((e) => (dc.readyState === "open" ? reject(e) : lost()));
      };
      try {
        await confirmed;
      } catch (e) {
        if (!signal.aborted) end();
        throw e;
      }
      end();
      setStatus(`${name} has arrived. It still has to be saved on the other device.`);
    });

  const sendFile = async (dc: RTCDataChannel, f: File, progress: JobContext["progress"]) => {
    const label = `Sending ${name}`;
    progress(label, 0);
    dc.send(JSON.stringify({ meta: { name, size: f.size, type: f.type || "application/octet-stream" } }));
    const buf = new Uint8Array(await f.arrayBuffer());
    dc.bufferedAmountLowThreshold = 1 << 18;
    for (let off = 0; off < buf.length; off += CHUNK) {
      if (dc.bufferedAmount > 1 << 20) {
        await new Promise<void>((r) => dc.addEventListener("bufferedamountlow", () => r(), { once: true }));
      }
      dc.send(buf.subarray(off, off + CHUNK));
      // what is still queued here has not left yet
      progress(label, Math.max(0, Math.min(buf.length, off + CHUNK) - dc.bufferedAmount) / buf.length);
    }
    dc.send(JSON.stringify({ done: true }));
    progress("Waiting until it has arrived");
  };

  // ── RECEIVER ──────────────────────────────────────────────────────────────
  const receive = () => {
    setStatus("");
    return job.start(async ({ signal, progress }) => {
      const wrong = "That is not an invite code. Copy the whole code and paste it again.";
      const offer = decode(theirCode, "offer");
      if (!offer) throw new Say(wrong);
      progress("Making the reply code");
      signal.addEventListener("abort", end);
      const pc = new RTCPeerConnection(ICE);
      pcRef.current = pc;
      try {
        await pc.setRemoteDescription(offer).catch(() => {
          throw new Say(wrong);
        });
        await pc.setLocalDescription(await pc.createAnswer());
        await waitIce(pc);
        signal.throwIfAborted();
        setMyCode(encode(pc.localDescription));
        progress("Waiting for the other device");
        const { promise: arrival, resolve, reject } = Promise.withResolvers<File>();
        let open = false;
        const lost = () => reject(new Say("The connection broke before the whole file had arrived. Make new codes and try again."));
        pc.onconnectionstatechange = () => {
          if (pc.connectionState !== "failed") return;
          if (open) lost();
          // some browsers still connect after this, once the reply is pasted
          else setStatus("No connection yet. If the other person has already pasted your reply, press Cancel and make new codes together.");
        };
        pc.ondatachannel = ({ channel: dc }) => {
          open = true;
          setStatus("");
          dc.binaryType = "arraybuffer";
          const parts: ArrayBuffer[] = [];
          let got = 0;
          let meta: { name: string; size: number; type: string } | null = null;
          dc.onclose = lost;
          dc.onmessage = (ev) => {
            if (typeof ev.data !== "string") {
              parts.push(ev.data);
              got += ev.data.byteLength;
              if (meta) progress(`Receiving ${meta.name}`, Math.min(1, got / meta.size));
              return;
            }
            const m = JSON.parse(ev.data);
            if (m.meta) meta = m.meta;
            else if (m.done && meta) {
              if (got !== meta.size) return lost();
              resolve(new File(parts, meta.name, { type: meta.type }));
              if (dc.readyState === "open") dc.send(JSON.stringify({ ok: true }));
            }
          };
        };
        const output = await arrival;
        // the result takes this page's place; let the confirmation get out before closing
        pcRef.current = null;
        setTimeout(() => pc.close(), 5000);
        desk.finish({ slug: "share", title: "It arrived", note: "Press Save to keep it: pulp does not keep a copy.", output });
      } catch (e) {
        if (!signal.aborted) end();
        throw e;
      }
    });
  };

  const codeBox = (label: string, value: string) => (
    <Field label={label}>
      {(id) => (
        <>
          <textarea id={id} readOnly value={value} rows={3} className="field resize-none break-all font-mono pointer-fine:!text-[12px]" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn mt-2 w-full" onClick={async () => desk.toast((await copyText(value)) ? "Code copied" : "Select the code and copy it yourself: this browser blocked it")}>
            <Icon name="copy" size={17} /> Copy the code
          </button>
        </>
      )}
    </Field>
  );
  const pasteBox = (label: string) => (
    <Field label={label}>
      {(id) => <textarea id={id} value={theirCode} onChange={(e) => setTheirCode(e.target.value)} rows={3} className="field resize-none break-all font-mono pointer-fine:!text-[12px]" />}
    </Field>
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
    role === "receive" ? (
      <Act job={job} label="Make the reply code" onRun={() => void receive()} disabled={!theirCode.trim()} />
    ) : !file ? undefined : myCode ? (
      <Act
        job={job}
        label="Connect and send"
        onRun={() => void connectAndSend()}
        disabled={!theirCode.trim()}
        extra={
          <button
            className="btn mb-2 w-full"
            onClick={() => {
              job.cancel();
              end();
            }}
          >
            Cancel
          </button>
        }
      />
    ) : (
      <Act job={job} label="Make an invite code" onRun={() => void createInvite()} />
    );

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
          if (live) return stay();
          setRole(r);
          job.cancel();
          end();
        }}
      />
      {status && (
        <p role="status" className="text-[15px] font-medium">
          {status}
        </p>
      )}
      {role === "send" && file && <Note>{desk.files.length > 1 ? `This sends only ${name}. Each other file needs its own two codes.` : `This sends ${name}.`}</Note>}
      {role === "send" ? (
        myCode ? (
          <>
            {codeBox("1. Send this code to the other person", myCode)}
            {pasteBox("2. Paste the reply they send back")}
          </>
        ) : (
          <Note>Open pulp on the other device, choose Receive, and swap two codes by chat.</Note>
        )
      ) : (
        <>
          {pasteBox("1. Paste the invite code")}
          {myCode && codeBox("2. Send this reply back", myCode)}
        </>
      )}
      <Note>Paste the reply within a minute or so: later the devices may not connect. Keep both pages open and both screens on until the file has arrived.</Note>
      <Note>The file goes from one device to the other, encrypted. Google’s public address service helps them find each other and never sees the file.</Note>
      <Note>A code contains this device’s internet address, so send it only to the person it is for.</Note>
    </Layout>
  );
}
