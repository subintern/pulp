import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OpTool } from "@/components/tools/OpTool";

export const metadata: Metadata = {
  title: "page numbers — pulp",
  description: "add page numbers to the bottom of every page — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="page numbers" blurb="add “n / total” to the bottom of every page. use n and total in the format. nothing uploads.">
      <OpTool
        opId="pageNumbers"
        fields={[
          { key: "format", label: "format (n = page, total = count)", type: "text" },
          { key: "size", label: "font size", type: "number", step: 1, min: 6, max: 24 },
        ]}
      />
    </ToolShell>
  );
}
