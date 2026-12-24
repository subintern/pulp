import { FingerprintTool } from "@/components/tools/FingerprintTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("fingerprint");

export default function Page() {
  return <FingerprintTool />;
}
