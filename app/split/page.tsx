import { SplitTool } from "@/components/tools/SplitTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("split");

export default function Page() {
  return <SplitTool />;
}
