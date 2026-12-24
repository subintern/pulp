import { InspectTool } from "@/components/tools/InspectTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("inspect");

export default function Page() {
  return <InspectTool />;
}
