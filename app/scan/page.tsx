import { ScanTool } from "@/components/tools/PhotoTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("scan");

export default function Page() {
  return <ScanTool />;
}
