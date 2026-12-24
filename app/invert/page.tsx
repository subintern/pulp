import { InvertTool } from "@/components/tools/InvertTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("invert");

export default function Page() {
  return <InvertTool />;
}
