import { ShareTool } from "@/components/tools/ShareTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("share");

export default function Page() {
  return <ShareTool />;
}
