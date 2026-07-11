"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { download, formatSize, isPdf, loadPdfLib } from "@/lib/pdf";

interface Meta {
  [k: string]: string;
}

export function InspectTool() {
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState<Meta>({});
  const [pageCount, setPageCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(await f.arrayBuffer(), {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      const m: Meta = {};
      const read = (label: string, fn: () => string | Date | undefined) => {
        try {
          const v = fn();
          if (v) m[label] = v instanceof Date ? v.toISOString() : v;
        } catch {}
      };
      read("Title", () => doc.getTitle());
      read("Author", () => doc.getAuthor());
      read("Subject", () => doc.getSubject());
      read("Keywords", () => doc.getKeywords());
      read("Creator", () => doc.getCreator());
      read("Producer", () => doc.getProducer());
      read("CreationDate", () => doc.getCreationDate());
      read("ModificationDate", () => doc.getModificationDate());
      setFile(f);
      setMeta(m);
      setPageCount(doc.getPageCount());
      setMsg("");
    } catch (e) {
      setMsg(`couldn't read this PDF: ${(e as Error).message}`);
    }
  };

  const strip = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      doc.setTitle("");
      doc.setAuthor("");
      doc.setSubject("");
      doc.setKeywords([]);
      doc.setCreator("");
      doc.setProducer("");
      doc.setCreationDate(new Date(0));
      doc.setModificationDate(new Date(0));
      const bytes = await doc.save();
      download(bytes, `${file.name.replace(/\.pdf$/i, "")}_clean.pdf`, "application/pdf");
      setMsg("metadata stripped — clean copy downloaded ✓");
    } catch (e) {
      setMsg(`strip failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label="add a PDF to inspect" onFiles={(fs) => load(fs[0])} />
      {file && (
        <>
          <table className="w-full text-xs border border-border">
            <tbody className="divide-y divide-border">
              <tr className="bg-card">
                <td className="px-4 py-2 text-muted-foreground w-40">File</td>
                <td className="px-4 py-2">
                  {file.name} · {formatSize(file.size)} · {pageCount} pages
                </td>
              </tr>
              {Object.entries(meta).map(([k, v]) => (
                <tr key={k} className="bg-card">
                  <td className="px-4 py-2 text-muted-foreground">{k}</td>
                  <td className="px-4 py-2 break-all">{v}</td>
                </tr>
              ))}
              {Object.keys(meta).length === 0 && (
                <tr className="bg-card">
                  <td className="px-4 py-2 text-muted-foreground" colSpan={2}>
                    no document metadata found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <button
            onClick={strip}
            disabled={busy}
            className="bg-primary text-primary-foreground px-6 py-2 text-sm disabled:opacity-40"
          >
            {busy ? "stripping…" : "strip metadata & download"}
          </button>
        </>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}
