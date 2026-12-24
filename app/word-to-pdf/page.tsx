import { WordToPdfTool } from "@/components/tools/OfficeTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("word-to-pdf");

export default function Page() {
  return <WordToPdfTool />;
}
