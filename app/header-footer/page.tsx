import { HeaderFooterTool } from "@/components/tools/StampTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("header-footer");

export default function Page() {
  return <HeaderFooterTool />;
}
