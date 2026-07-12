import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { PdfToImagesTool } from "@/components/tools/PdfToImagesTool";

export const metadata: Metadata = {
  title: "pdf → images — pulp",
  description: "render every page to png or jpg at 144–600 dpi. runs entirely in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="pdf → images" blurb="render every page to png or jpg at 144–600 dpi. runs entirely in your browser — nothing uploads.">
      <PdfToImagesTool />
    </ToolShell>
  );
}
