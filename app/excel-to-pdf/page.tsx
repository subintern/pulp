import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { ExcelToPdfTool } from "@/components/tools/ExcelToPdfTool";

export const metadata: Metadata = {
  title: "excel → pdf — pulp",
  description: "convert an .xlsx spreadsheet to a table PDF in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="excel → pdf" blurb="convert the first sheet of an .xlsx into a table PDF. converted on your device — nothing uploads.">
      <ExcelToPdfTool />
    </ToolShell>
  );
}
