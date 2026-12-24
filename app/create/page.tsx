import { CreateTool } from "@/components/tools/CreateTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("create");

export default function Page() {
  return <CreateTool />;
}
