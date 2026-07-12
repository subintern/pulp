import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { CreateTool } from "@/components/tools/CreateTool";

export const metadata: Metadata = {
  title: "create — pulp",
  description: "write Markdown or plain text and turn it into a PDF, entirely in your browser.",
};

export default function Page() {
  return (
    <ToolShell name="create" blurb="write Markdown or plain text and turn it into a PDF. nothing uploads.">
      <CreateTool />
    </ToolShell>
  );
}
