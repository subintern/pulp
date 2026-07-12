import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OpTool } from "@/components/tools/OpTool";

export const metadata: Metadata = {
  title: "header / footer — pulp",
  description: "add headers and footers with page/date tokens — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="header / footer" blurb="add a header and/or footer to every page. tokens: {page} {total} {date}. nothing uploads.">
      <OpTool
        opId="headerFooter"
        fields={[
          { key: "header", label: "header (leave blank for none)", type: "text" },
          { key: "footer", label: "footer (leave blank for none)", type: "text" },
          { key: "size", label: "font size", type: "number", step: 1, min: 6, max: 24 },
        ]}
      />
    </ToolShell>
  );
}
