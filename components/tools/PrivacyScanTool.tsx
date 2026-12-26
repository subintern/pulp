"use client";

import { useState } from "react";
import { ToolRow } from "@/components/Finder";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace, type Ready } from "@/components/Workspace";
import { Note } from "@/components/ui";
import type { Finding, Scan, Severity } from "@/lib/scanner";
import { tool } from "@/lib/tools";

const SEVERITY: Record<Severity, { name: string; tint: string }> = {
  CRITICAL: { name: "Do not share", tint: "var(--tint-rose)" },
  HIGH: { name: "Take care", tint: "var(--tint-yellow)" },
  MEDIUM: { name: "Worth a look", tint: "var(--tint-blue)" },
};

const HIDDEN: Record<string, string> = { Producer: "Saved by", Creator: "Made with", ModDate: "Changed", CreationDate: "Created", "Author (XMP)": "Author" };

/** "page 3", "pages 2, 4" */
const pagesOf = (list: number[]) => `page${list.length > 1 ? "s" : ""} ${list.slice(0, 12).join(", ")}${list.length > 12 ? ` and ${list.length - 12} more` : ""}`;

/** The scanner names hidden info by its PDF key, with PDF dates (D:20261224…). */
function plain(f: Finding): { label: string; value: string } {
  const key = f.label.replace(/^Metadata · /, "");
  const d = /^D:(\d{4})(\d\d)(\d\d)/.exec(f.value);
  return { label: HIDDEN[key] ?? key, value: d ? new Date(+d[1], +d[2] - 1, +d[3]).toLocaleDateString("en", { dateStyle: "medium" }) : f.value };
}

export function PrivacyScanTool() {
  return <Workspace slug="privacy-scan">{(r) => <PrivacyScan key={r.file.name + r.file.size} {...r} />}</Workspace>;
}

function PrivacyScan({ file, info }: Ready) {
  const job = useJob();
  const [scan, setScan] = useState<Scan | null>(null);
  const found = scan?.findings;
  const run = () =>
    job.start(async (ctx) => {
      const { scanPdf } = await import("@/lib/scanner");
      const result = await scanPdf(file, (pct) => ctx.progress("Checking", pct / 100));
      ctx.signal.throwIfAborted();
      setScan(result);
    });
  const locked = info?.locked;
  const allPictures = !!scan && scan.unread.length === info?.pages;
  return (
    <Layout stage={<Pages file={file} />} act={<Act job={job} label={found ? "Check again" : "Check this PDF"} disabled={locked} why="Unlock it first." onRun={run} />}>
      <PanelHead slug="privacy-scan" title={found ? (found.length ? `${found.length} ${found.length === 1 ? "thing" : "things"} to look at` : allPictures ? "No text to check" : "Nothing found") : undefined} />
      {!found && <Note>Looks for Aadhaar, PAN, GST, IFSC, Indian passport, bank and phone numbers, other phone numbers that start with +, cards, emails, addresses on the web, birth dates and text too small to see.</Note>}
      {!found && info && !info.hasText && <Note>Only words that are text can be checked, not pictures of words.</Note>}
      {scan && (
        <Note>
          {found?.length === 0 && !allPictures && "None of the patterns pulp knows are in the text. "}
          {scan.unread.length > 0 && `pulp sees next to no words on ${pagesOf(scan.unread)}. `}
          Words inside pictures are not checked. Look through the PDF yourself too.
        </Note>
      )}
      {found && found.length > 0 && (
        <>
          <ToolRow card tool={tool("redact")} />
          {found.some((f) => f.page === null) && <ToolRow card tool={tool("inspect")} />}
          <ul className="grid gap-2">
            {found.map((f) => (
              <li key={f.id} className="rounded-2xl border border-border px-4 py-3 text-[14.5px]" style={{ background: `color-mix(in oklab, ${SEVERITY[f.severity].tint} 12%, transparent)` }}>
                <div className="flex justify-between gap-3 text-[13px] text-muted-foreground">
                  <span className="font-semibold text-foreground">{plain(f).label}</span>
                  {f.page ? pagesOf(f.pages) : "hidden info"}
                </div>
                <div className="mt-0.5 break-words font-medium">{plain(f).value}</div>
                {f.page && <div className="mt-0.5 break-words text-[13px] text-muted-foreground">{f.context}</div>}
                {f.page && <div className="mt-1 text-[13px] font-semibold">{SEVERITY[f.severity].name}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Layout>
  );
}
