"use client";

import { useEffect } from "react";

/** Register the service worker so pulp is installable and works offline. */
export function PWARegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    // an installed app gets the pages and engines of the tools before they are needed
    const installed = () => void navigator.serviceWorker.ready.then((r) => r.active?.postMessage("installed"));
    if (matchMedia("(display-mode: standalone)").matches) installed();
    window.addEventListener("appinstalled", installed);
    const register = () =>
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* offline support is a progressive enhancement — ignore failures */
      });
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register);
    return () => {
      window.removeEventListener("load", register);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  return null;
}
