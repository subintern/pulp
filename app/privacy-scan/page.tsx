import { PrivacyScanTool } from "@/components/tools/PrivacyScanTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("privacy-scan");

export default function Page() {
  return <PrivacyScanTool />;
}
