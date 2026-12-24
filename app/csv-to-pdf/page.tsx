import { CsvToPdfTool } from "@/components/tools/OfficeTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("csv-to-pdf");

export default function Page() {
  return <CsvToPdfTool />;
}
