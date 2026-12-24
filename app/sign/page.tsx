import { SignTool } from "@/components/tools/SignTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("sign");

export default function Page() {
  return <SignTool />;
}
