import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { InspectTool } from "@/components/tools/InspectTool";

export const metadata: Metadata = {
  title: "inspect — pulp",
  description: "see what metadata a PDF carries \u2014 author, tools, timestamps \u2014 and strip it in one click. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="inspect" blurb="see what metadata a PDF carries \u2014 author, tools, timestamps \u2014 and strip it in one click. runs entirely in your browser \u2014 nothing uploads.">
      <InspectTool />
    </ToolShell>
  );
}
