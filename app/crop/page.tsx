import { CropTool } from "@/components/tools/StampTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("crop");

export default function Page() {
  return <CropTool />;
}
