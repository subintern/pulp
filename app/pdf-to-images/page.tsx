import { PdfToImagesTool } from "@/components/tools/ExportTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("pdf-to-images");

export default function Page() {
  return <PdfToImagesTool />;
}
