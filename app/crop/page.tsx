import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OpTool } from "@/components/tools/OpTool";

export const metadata: Metadata = {
  title: "crop — pulp",
  description: "trim margins off every page — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="crop" blurb="trim points off each edge of every page (72 pt = 1 inch). nothing uploads.">
      <OpTool
        opId="crop"
        fields={[
          { key: "top", label: "top (pt)", type: "number", step: 1, min: 0 },
          { key: "right", label: "right (pt)", type: "number", step: 1, min: 0 },
          { key: "bottom", label: "bottom (pt)", type: "number", step: 1, min: 0 },
          { key: "left", label: "left (pt)", type: "number", step: 1, min: 0 },
        ]}
      />
    </ToolShell>
  );
}
