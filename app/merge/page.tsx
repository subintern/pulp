import { MergeTool } from "@/components/tools/MergeTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("merge");

export default function Page() {
  return <MergeTool />;
}
