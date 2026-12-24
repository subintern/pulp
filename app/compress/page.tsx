import { CompressTool } from "@/components/tools/CompressTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("compress");

export default function Page() {
  return <CompressTool />;
}
