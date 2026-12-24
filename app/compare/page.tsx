import { CompareTool } from "@/components/tools/CompareTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("compare");

export default function Page() {
  return <CompareTool />;
}
