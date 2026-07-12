import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { CsvToPdfTool } from "@/components/tools/CsvToPdfTool";

export const metadata: Metadata = {
  title: "csv → pdf — pulp",
  description: "turn a CSV into a clean table PDF, entirely in your browser.",
};

export default function Page() {
  return (
    <ToolShell name="csv → pdf" blurb="turn a CSV into a clean landscape table PDF with a repeating header. nothing uploads.">
      <CsvToPdfTool />
    </ToolShell>
  );
}
