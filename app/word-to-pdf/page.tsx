import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { WordToPdfTool } from "@/components/tools/WordToPdfTool";

export const metadata: Metadata = {
  title: "word → pdf — pulp",
  description: "convert a .docx to PDF in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="word → pdf" blurb="convert a .docx document to PDF. converted on your device — nothing uploads.">
      <WordToPdfTool />
    </ToolShell>
  );
}
