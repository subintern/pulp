import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { FingerprintTool } from "@/components/tools/FingerprintTool";

export const metadata: Metadata = {
  title: "fingerprint — pulp",
  description: "compute SHA-256 / SHA-1 hashes of any file to verify integrity — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="fingerprint" blurb="compute SHA-256 / SHA-1 hashes of any file to verify it hasn't changed. nothing uploads.">
      <FingerprintTool />
    </ToolShell>
  );
}
