import { ImagesToPdfTool } from "@/components/tools/PhotoTools";
import { toolMetadata } from "@/lib/tools";

export const metadata = toolMetadata("images-to-pdf");

export default function Page() {
  return <ImagesToPdfTool />;
}
