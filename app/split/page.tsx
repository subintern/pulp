import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { SplitTool } from "@/components/tools/SplitTool";

export const metadata: Metadata = {
  title: "split — pulp",
  description: "extract page ranges, explode every page to its own file, or stitch selected ranges back into one PDF. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="split" blurb="extract page ranges, explode every page to its own file, or stitch selected ranges back into one PDF. runs entirely in your browser \u2014 nothing uploads.">
      <SplitTool />
    </ToolShell>
  );
}
