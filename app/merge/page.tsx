import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { MergeTool } from "@/components/tools/MergeTool";

export const metadata: Metadata = {
  title: "merge — pulp",
  description: "combine multiple PDFs into one document, in the order you set. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="merge" blurb="combine multiple PDFs into one document, in the order you set. runs entirely in your browser \u2014 nothing uploads.">
      <MergeTool />
    </ToolShell>
  );
}
