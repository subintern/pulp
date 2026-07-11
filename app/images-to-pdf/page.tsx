import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { ImagesToPdfTool } from "@/components/tools/ImagesToPdfTool";

export const metadata: Metadata = {
  title: "images → pdf — pulp",
  description: "turn jpg / png / webp images into a single PDF, one page per image. runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="images → pdf" blurb="turn jpg / png / webp images into a single PDF, one page per image. runs entirely in your browser \u2014 nothing uploads.">
      <ImagesToPdfTool />
    </ToolShell>
  );
}
