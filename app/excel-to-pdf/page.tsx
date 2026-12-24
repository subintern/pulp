import { ExcelToPdfTool } from "@/components/tools/OfficeTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("excel-to-pdf");

export default function Page() {
  return <ExcelToPdfTool />;
}
