import { EncryptTool } from "@/components/tools/EncryptTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("encrypt");

export default function Page() {
  return <EncryptTool />;
}
