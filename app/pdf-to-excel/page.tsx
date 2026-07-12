import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { PdfToExcelTool } from "@/components/tools/PdfToExcelTool";

export const metadata: Metadata = {
  title: "pdf → excel — pulp",
  description: "extract PDF tables into an .xlsx spreadsheet in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="pdf → excel" blurb="extract a PDF's text into an .xlsx spreadsheet, one sheet per page. done on your device — nothing uploads.">
      <PdfToExcelTool />
    </ToolShell>
  );
}
