import { WorkflowTool } from "@/components/tools/WorkflowTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("workflow");

export default function Page() {
  return <WorkflowTool />;
}
