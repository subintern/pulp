import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { ExtractTextTool } from "@/components/tools/ExtractTextTool";

export const metadata: Metadata = {
  title: "extract text — pulp",
  description: "pull the text layer out of a PDF into a .txt file. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="extract text" blurb="pull the text layer out of a PDF into a .txt file. runs entirely in your browser \u2014 nothing uploads.">
      <ExtractTextTool />
    </ToolShell>
  );
}
