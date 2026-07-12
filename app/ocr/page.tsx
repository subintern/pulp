import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { OcrTool } from "@/components/tools/OcrTool";

export const metadata: Metadata = {
  title: "ocr — pulp",
  description: "pull text out of scanned PDFs with on-device OCR — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="ocr" blurb="read text out of scanned PDFs (no text layer) with on-device OCR. nothing uploads.">
      <OcrTool />
    </ToolShell>
  );
}
