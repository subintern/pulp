"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib, loadPdfjs, tick } from "@/lib/pdf";

export function UnlockTool() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState("");

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    setProgress("unlocking…");
    try {
      const pdfjs = await loadPdfjs();
      const { PDFDocument } = await loadPdfLib();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), password }).promise;
      const out = await PDFDocument.create();
      for (let i = 1; i <= doc.numPages; i++) {
        setProgress(`page ${i} / ${doc.numPages}…`);
        const page = await doc.getPage(i);
        const scale = 2;
        const vp = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({
          canvasContext: canvas.getContext("2d", { alpha: false })!,
          viewport: vp,
        } as Parameters<typeof page.render>[0]).promise;
        const jpg = canvas.toDataURL("image/jpeg", 0.95);
        const embedded = await out.embedJpg(jpg);
        out.addPage([vp.width / scale, vp.height / scale]).drawImage(embedded, {
          x: 0,
          y: 0,
          width: vp.width / scale,
          height: vp.height / scale,
        });
        await tick(0);
      }
      const bytes = await out.save();
      download(bytes, `unlocked_${file.name}`, "application/pdf");
      setMsg(`unlocked ${doc.numPages} pages · ${formatSize(bytes.byteLength)} ✓`);
    } catch (e) {
      const m = (e as Error).message || "";
      setMsg(
        /password/i.test(m)
          ? "wrong password (or this PDF needs one)"
          : `unlock failed: ${m}`
      );
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone
        accept="application/pdf"
        label={file ? file.name : "drop a password-protected PDF"}
        onFiles={(fs) => (isPdf(fs[0]) ? (setFile(fs[0]), setMsg("")) : setMsg("that's not a PDF"))}
      />
      <label className="flex flex-col gap-1 text-sm max-w-sm">
        <span className="text-xs text-muted-foreground">password</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && run()}
          className="border border-border bg-card px-3 py-2 text-sm"
          placeholder="the PDF's open password"
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          onClick={run}
          disabled={!file || busy}
          className="bg-accent text-accent-foreground px-4 py-2 text-sm disabled:opacity-40"
        >
          {busy ? "unlocking…" : "unlock"}
        </button>
        {progress && <span className="text-xs text-accent">{progress}</span>}
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        removes the password by rebuilding the PDF from rendered pages — the output is unencrypted and
        text becomes flat images. everything runs on your device; the password is never sent anywhere.
      </p>
    </div>
  );
}
