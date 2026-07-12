import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { RepairTool } from "@/components/tools/RepairTool";

export const metadata: Metadata = {
  title: "repair — pulp",
  description: "re-parse and rebuild a broken PDF so it opens again. runs in your browser, nothing uploads.",
};

export default function Page() {
  return (
    <ToolShell name="repair" blurb="re-parse and rebuild a broken PDF so it opens again. nothing uploads.">
      <RepairTool />
    </ToolShell>
  );
}
