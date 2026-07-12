import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { CompressTool } from "@/components/tools/CompressTool";

export const metadata: Metadata = {
  title: "compress — pulp",
  description: "real ghostscript compiled to webassembly, running in your browser — quality presets or a target file size. runs entirely in your browser — nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="compress" blurb="real ghostscript compiled to webassembly, running in your browser — quality presets or a target file size. runs entirely in your browser — nothing uploads.">
      <CompressTool />
    </ToolShell>
  );
}
