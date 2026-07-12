import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { ScanTool } from "@/components/tools/ScanTool";

export const metadata: Metadata = {
  title: "scan — pulp",
  description: "turn phone photos of documents into a clean scanned PDF — enhance presets, all in your browser.",
};

export default function Page() {
  return (
    <ToolShell name="scan" blurb="turn phone photos of documents into a clean, high-contrast scanned PDF. nothing uploads.">
      <ScanTool />
    </ToolShell>
  );
}
