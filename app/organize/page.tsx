import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OrganizeTool } from "@/components/tools/OrganizeTool";

export const metadata: Metadata = {
  title: "organize — pulp",
  description: "drag to reorder, rotate, and delete pages with live thumbnails. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="organize" blurb="drag to reorder, rotate, and delete pages with live thumbnails. runs entirely in your browser \u2014 nothing uploads.">
      <OrganizeTool />
    </ToolShell>
  );
}
