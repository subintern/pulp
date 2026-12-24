import { RepairTool } from "@/components/tools/RepairTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("repair");

export default function Page() {
  return <RepairTool />;
}
