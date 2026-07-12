import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { InvertTool } from "@/components/tools/InvertTool";

export const metadata: Metadata = {
  title: "invert — pulp",
  description: "invert PDF colors for a night-friendly dark version — all in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="invert" blurb="flip every color for a night-friendly, light-on-dark PDF. nothing uploads.">
      <InvertTool />
    </ToolShell>
  );
}
