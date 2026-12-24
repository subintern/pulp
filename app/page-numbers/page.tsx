import { PageNumbersTool } from "@/components/tools/StampTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("page-numbers");

export default function Page() {
  return <PageNumbersTool />;
}
