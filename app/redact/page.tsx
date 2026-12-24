import { RedactTool } from "@/components/tools/RedactTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("redact");

export default function Page() {
  return <RedactTool />;
}
