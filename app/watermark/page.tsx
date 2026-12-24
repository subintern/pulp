import { WatermarkTool } from "@/components/tools/StampTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("watermark");

export default function Page() {
  return <WatermarkTool />;
}
