import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OpTool } from "@/components/tools/OpTool";

export const metadata: Metadata = {
  title: "watermark — pulp",
  description: "stamp diagonal text across every page — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="watermark" blurb="stamp diagonal text across every page. nothing uploads.">
      <OpTool
        opId="watermark"
        fields={[
          { key: "text", label: "text", type: "text" },
          { key: "opacity", label: "opacity (0.02–1)", type: "number", step: 0.01, min: 0.02, max: 1 },
          { key: "size", label: "font size", type: "number", step: 1, min: 8, max: 200 },
        ]}
      />
    </ToolShell>
  );
}
