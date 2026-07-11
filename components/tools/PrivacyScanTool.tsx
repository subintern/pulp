"use client";

import { useState } from "react";
import { Dropzone } from "@/components/Dropzone";
import { isPdf } from "@/lib/pdf";
import { scanPdf, type Finding, type Severity } from "@/lib/scanner";

const SEV_STYLE: Record<Severity, string> = {
  CRITICAL: "text-destructive",
  HIGH: "text-accent",
  MEDIUM: "text-muted-foreground",
};

export function PrivacyScanTool() {
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async (f: File) => {
    if (!isPdf(f)) return setMsg("that's not a PDF");
    setBusy(true);
    setFindings(null);
    setMsg("");
    try {
      const result = await scanPdf(f, setProgress);
      setFindings(result.findings);
      setMsg(
        result.findings.length
          ? `${result.findings.length} finding${result.findings.length !== 1 ? "s" : ""} across ${result.pageCount} pages`
          : `clean — nothing detected across ${result.pageCount} pages ✓`
      );
    } catch (e) {
      setMsg(`scan failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Dropzone accept="application/pdf" label="add a PDF to scan for PII" onFiles={(fs) => run(fs[0])} />
      {busy && (
        <div className="text-xs text-muted-foreground">
          scanning… {progress}%
          <div className="mt-2 h-1 bg-secondary">
            <div className="h-1 bg-accent transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {msg && !busy && <p className="text-xs text-muted-foreground">{msg}</p>}
      {findings && findings.length > 0 && (
        <ul className="border border-border divide-y divide-border">
          {findings.map((f) => (
            <li key={f.id} className="bg-card px-4 py-3 text-xs">
              <div className="flex items-center gap-3">
                <span className={`font-semibold ${SEV_STYLE[f.severity]}`}>■ {f.severity}</span>
                <span className="font-semibold">{f.label}</span>
                {f.page && <span className="text-muted-foreground">page {f.page}</span>}
              </div>
              <div className="mt-1 break-all">{f.value}</div>
              <div className="mt-1 text-muted-foreground break-words">{f.context}</div>
            </li>
          ))}
        </ul>
      )}
      {findings && findings.length > 0 && (
        <p className="text-xs text-muted-foreground">
          to remove metadata findings, run the file through{" "}
          <a href="/inspect" className="text-accent hover:underline">
            ./inspect
          </a>
          . detection covers aadhaar, PAN, GST, IFSC, passports, luhn-validated cards,
          bank a/c (keyword-gated), phones, emails, IPs, DOBs, URLs, and invisible
          text layers.
        </p>
      )}
    </div>
  );
}
