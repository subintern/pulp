import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { WorkflowTool } from "@/components/tools/WorkflowTool";

export const metadata: Metadata = {
  title: "workflow — pulp",
  description:
    "chain tools into one pipeline — compress, number, watermark, strip — and run them in a single pass. everything stays in your browser.",
};

export default function Page() {
  return (
    <ToolShell
      name="workflow"
      blurb="chain several tools into one pipeline and run them in a single pass — pick a preset or build your own. nothing uploads."
    >
      <WorkflowTool />
    </ToolShell>
  );
}
