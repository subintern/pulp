import { PdfToExcelTool } from "@/components/tools/ExportTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("pdf-to-excel");

export default function Page() {
  return <PdfToExcelTool />;
}
