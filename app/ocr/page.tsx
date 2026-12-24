import { OcrTool } from "@/components/tools/ExportTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("ocr");

export default function Page() {
  return <OcrTool />;
}
