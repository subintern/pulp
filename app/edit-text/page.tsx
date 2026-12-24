import { EditTextTool } from "@/components/tools/EditTextTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("edit-text");

export default function Page() {
  return <EditTextTool />;
}
