import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { InspectTool } from "@/components/tools/InspectTool";

export const metadata: Metadata = {
  title: "inspect — pulp",
  description: "see what metadata a PDF carries — author, tools, timestamps — and strip it in one click. runs entirely in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="inspect" blurb="see what metadata a PDF carries — author, tools, timestamps — and strip it in one click. runs entirely in your browser — nothing uploads.">
      <InspectTool />
    </ToolShell>
  );
}
