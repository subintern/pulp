import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { UnlockTool } from "@/components/tools/UnlockTool";

export const metadata: Metadata = {
  title: "unlock — pulp",
  description: "remove a PDF password you know — rebuilds the file unencrypted, on your device. nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="unlock" blurb="remove a password you know — the output is unencrypted. the password never leaves your device.">
      <UnlockTool />
    </ToolShell>
  );
}
