import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { EncryptTool } from "@/components/tools/EncryptTool";

export const metadata: Metadata = {
  title: "encrypt — pulp",
  description: "password-protect a PDF with the standard security handler (RC4-128). runs entirely in your browser \u2014 nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="encrypt" blurb="password-protect a PDF with the standard security handler (RC4-128). runs entirely in your browser \u2014 nothing uploads.">
      <EncryptTool />
    </ToolShell>
  );
}
