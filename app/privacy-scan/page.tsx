import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { PrivacyScanTool } from "@/components/tools/PrivacyScanTool";

export const metadata: Metadata = {
  title: "privacy scan — pulp",
  description: "scan for PII before you share: identity numbers, cards, bank details, contacts, invisible text layers. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="privacy scan" blurb="scan for PII before you share: identity numbers, cards, bank details, contacts, invisible text layers. runs entirely in your browser \u2014 nothing uploads.">
      <PrivacyScanTool />
    </ToolShell>
  );
}
