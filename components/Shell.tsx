"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useDesk } from "./Desk";
import { FinderDialog } from "./Finder";
import { Top } from "./Top";
import { OPENS_EMPTY } from "./Workspace";

/** With a document open the page is a desk that fills the screen; without, it scrolls. */
export function Shell({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  const { file, arrival } = useDesk();
  const slug = usePathname().slice(1);
  const working = slug !== "licences" && ((file && !arrival) || OPENS_EMPTY.has(slug));
  return (
    <div className={working ? "desk" : "flex min-h-dvh flex-col"}>
      <Top />
      {children}
      {!working && footer}
      <FinderDialog />
    </div>
  );
}
