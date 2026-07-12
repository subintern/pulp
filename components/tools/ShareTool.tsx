"use client";

import { useRef, useState } from "react";
import { deflateSync, inflateSync, strToU8, strFromU8 } from "fflate";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize } from "@/lib/pdf";

// ── signaling codes ─────────────────────────────────────────────────────────
// The offer/answer SDP is the only thing exchanged out-of-band. We compress it
// and base64 it so it's a short, copy-pasteable "code". Nothing is sent to any
// server — the file itself flows peer-to-peer over the WebRTC data channel.

const b64 = (u8: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
const encode = (obj: unknown) => b64(deflateSync(strToU8(JSON.stringify(obj))));
const decode = (code: string) => JSON.parse(strFromU8(inflateSync(unb64(code))));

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
  const [role, setRole] = useState<Role>("send");
  const [file, setFile] = useState<File | null>(null);
  const [myCode, setMyCode] = useState(""); // offer (send) or answer (receive)
  const [theirCode, setTheirCode] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [copied, setCopied] = useState(false);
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

  const copy = (t: string) => {
    navigator.clipboard.writeText(t);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  // ── SENDER ────────────────────────────────────────────────────────────────
  const createInvite = async () => {
    if (!file) return;
    reset();
    setStatus("preparing invite…");
    const pc = new RTCPeerConnection(ICE);
    pcRef.current = pc;
    const dc = pc.createDataChannel("pulp");
    dc.binaryType = "arraybuffer";
    dcRef.current = dc;
    dc.onopen = () => sendFile(dc, file);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") setStatus("connection failed — check the codes and try again");
    };
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    setMyCode(encode(pc.localDescription));
    setStatus("share the invite code, then paste their reply below");
  };

  const acceptReply = async () => {
    const pc = pcRef.current;
    if (!pc || !theirCode.trim()) return;
    try {
      setStatus("connecting…");
      await pc.setRemoteDescription(decode(theirCode));
    } catch {
      setStatus("that reply code doesn't look right");
    }
  };

  const sendFile = async (dc: RTCDataChannel, f: File) => {
    setStatus(`connected — sending ${f.name}…`);
    dc.send(JSON.stringify({ meta: { name: f.name, size: f.size, type: f.type || "application/octet-stream" } }));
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
    setStatus(`sent ${f.name} ✓`);
  };

  // ── RECEIVER ──────────────────────────────────────────────────────────────
  const generateReply = async () => {
    if (!theirCode.trim()) return;
    reset();
    setStatus("preparing reply…");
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
            setStatus(`receiving ${meta!.name}…`);
          } else if (m.done && meta) {
            download(new Blob(received as unknown as BlobPart[], { type: meta.type }), meta.name, meta.type);
            setStatus(`received ${meta.name} · ${formatSize(meta.size)} ✓`);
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
      await pc.setRemoteDescription(decode(theirCode));
    } catch {
      setStatus("that invite code doesn't look right");
      return;
    }
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIce(pc);
    setMyCode(encode(pc.localDescription));
    setStatus("send this reply code back to the sender");
  };

  const codeBox = (label: string, value: string) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <button onClick={() => copy(value)} className="hover:text-accent">
          {copied ? "copied ✓" : "copy"}
        </button>
      </div>
      <textarea readOnly value={value} rows={4} className="w-full border border-border bg-card px-3 py-2 text-[11px] font-mono break-all resize-none" onClick={(e) => e.currentTarget.select()} />
    </div>
  );

  const pasteBox = (label: string, ph: string) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <textarea value={theirCode} onChange={(e) => setTheirCode(e.target.value)} rows={4} placeholder={ph} className="w-full border border-border bg-card px-3 py-2 text-[11px] font-mono resize-none" />
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 text-xs">
        {(["send", "receive"] as const).map((r) => (
          <button
            key={r}
            onClick={() => {
              setRole(r);
              reset();
              setFile(null);
            }}
            className={`px-4 py-1 border ${role === r ? "border-accent text-accent" : "border-border hover:border-accent"}`}
          >
            {r}
          </button>
        ))}
      </div>

      {role === "send" ? (
        <div className="space-y-5">
          <Dropzone accept="*/*" label={file ? file.name : "any file to send device-to-device"} onFiles={(fs) => setFile(fs[0])} />
          {file && !myCode && (
            <button onClick={createInvite} className="bg-accent text-accent-foreground px-4 py-2 text-sm">
              create invite code
            </button>
          )}
          {myCode && (
            <>
              {codeBox("1 · send this invite code to the other device", myCode)}
              {pasteBox("2 · paste their reply code here", "paste the reply code…")}
              <button onClick={acceptReply} disabled={!theirCode.trim()} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
                connect & send
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {pasteBox("1 · paste the sender's invite code", "paste the invite code…")}
          {!myCode && (
            <button onClick={generateReply} disabled={!theirCode.trim()} className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40">
              generate reply code
            </button>
          )}
          {myCode && codeBox("2 · send this reply code back to the sender", myCode)}
        </div>
      )}

      {(status || progress > 0) && (
        <div className="space-y-2">
          {progress > 0 && progress < 1 && (
            <div className="h-1 w-full bg-border">
              <div className="h-1 bg-accent transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
          {status && <p className="text-xs text-muted-foreground">{status}</p>}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        the file streams directly between the two devices over an encrypted WebRTC channel — it never
        touches a server. a public STUN server is used only to discover network addresses. works best
        when at least one device isn&rsquo;t behind a strict/symmetric NAT.
      </p>
    </div>
  );
}
