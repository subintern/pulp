import { UnlockTool } from "@/components/tools/UnlockTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("unlock");

export default function Page() {
  return <UnlockTool />;
}
