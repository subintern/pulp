import { RotateTool } from "@/components/tools/StampTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("rotate");

export default function Page() {
  return <RotateTool />;
}
