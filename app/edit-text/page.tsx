import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { EditTextTool } from "@/components/tools/EditTextTool";

export const metadata: Metadata = {
  title: "edit text — pulp",
  description: "edit the existing text in a PDF in place — click a line, type, download. nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="edit text" blurb="click any line of text and edit it in place. changed runs are covered and redrawn; the rest stays untouched. nothing uploads.">
      <EditTextTool />
    </ToolShell>
  );
}
