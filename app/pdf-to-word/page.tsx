import { PdfToWordTool } from "@/components/tools/ExportTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("pdf-to-word");

export default function Page() {
  return <PdfToWordTool />;
}
