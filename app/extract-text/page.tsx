import { ExtractTextTool } from "@/components/tools/ExportTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("extract-text");

export default function Page() {
  return <ExtractTextTool />;
}
