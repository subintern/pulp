import type { Metadata } from "next";
import { ToolShell } from "@/components/ToolShell";
import { ShareTool } from "@/components/tools/ShareTool";

export const metadata: Metadata = {
  title: "share — pulp",
  description: "send a file device-to-device over an encrypted peer-to-peer channel — it never touches a server.",
};

export default function Page() {
  return (
    <ToolShell name="share" blurb="send a file straight to another device over an encrypted peer-to-peer channel. it never touches a server.">
      <ShareTool />
    </ToolShell>
  );
}
