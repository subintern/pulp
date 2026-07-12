import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { CompareTool } from "@/components/tools/CompareTool";

export const metadata: Metadata = {
  title: "compare — pulp",
  description: "diff the text of two PDFs page by page. both files stay on your device.",
};

export default function Page() {
  return (
    <ToolShell name="compare" blurb="diff the text of two PDFs, page by page. both files stay on your device.">
      <CompareTool />
    </ToolShell>
  );
}
