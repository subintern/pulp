import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { PdfToWordTool } from "@/components/tools/PdfToWordTool";

export const metadata: Metadata = {
  title: "pdf → word — pulp",
  description: "convert a PDF's text into an editable .docx in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="pdf → word" blurb="convert a PDF's text into an editable .docx. done on your device — nothing uploads.">
      <PdfToWordTool />
    </ToolShell>
  );
}
