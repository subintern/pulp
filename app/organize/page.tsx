import { OrganizeTool } from "@/components/tools/OrganizeTool";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("organize");

export default function Page() {
  return <OrganizeTool />;
}
