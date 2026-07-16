"use client";

import { useEffect } from "react";
import { takeHandoff } from "./handoff";

/**
 * Auto-load a file from a `?src=<https url>` query param — the seam that lets
 * other subintern products (e.g. docshare's "Open in pulp") hand a file
 * straight to a tool. The bytes are fetched client-side and passed to the
 * tool's normal load handler; nothing is uploaded. The source must send CORS
 * (docshare does) for the cross-origin fetch to succeed.
 */
export function useSrcParam(load: (file: File) => void) {
  useEffect(() => {
    // a file handed over from another tool ("continue in →") wins over ?src=
    const handed = takeHandoff();
    if (handed) {
      load(handed);
      return;
    }
    const src = new URLSearchParams(window.location.search).get("src");
    if (!src || !/^https:\/\//i.test(src)) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok || cancelled) return;
        const blob = await res.blob();
        const name = decodeURIComponent(src.split("?")[0].split("/").pop() || "file");
        if (!cancelled) load(new File([blob], name, { type: blob.type || "application/octet-stream" }));
      } catch {
        /* cross-origin / network failure — user can still drop the file manually */
      }
    })();
    return () => {
      cancelled = true;
    };
    // run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
