import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { RedactTool } from "@/components/tools/RedactTool";

export const metadata: Metadata = {
  title: "redact — pulp",
  description: "permanently black out text and images — the covered content is removed, not hidden. nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="redact" blurb="drag to black out areas; covered content is permanently removed, not just hidden. nothing uploads.">
      <RedactTool />
    </ToolShell>
  );
}
