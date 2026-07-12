import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OpTool } from "@/components/tools/OpTool";

export const metadata: Metadata = {
  title: "rotate — pulp",
  description: "turn every page 90/180/270° — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="rotate" blurb="turn every page a quarter, half, or three-quarter turn. nothing uploads.">
      <OpTool
        opId="rotate"
        fields={[
          {
            key: "degrees",
            label: "rotation",
            type: "select",
            options: [
              { value: 90, label: "90° clockwise" },
              { value: 180, label: "180°" },
              { value: 270, label: "270° (90° ccw)" },
            ],
          },
        ]}
      />
    </ToolShell>
  );
}
