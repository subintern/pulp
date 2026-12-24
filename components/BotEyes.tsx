"use client";

import * as React from "react";

// Makes every [data-bot] on the page look at the pointer. One passive listener,
// one write per frame, on-screen bots only. Skipped for touch and reduced motion.
export default function BotEyes() {
  React.useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let raf = 0;
    let x = 0;
    let y = 0;

    const apply = () => {
      raf = 0;
      const bots = document.querySelectorAll<HTMLElement>("[data-bot]");
      const moves: [HTMLElement, number, number][] = [];
      for (const el of bots) {
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) continue;
        const dx = x - (r.left + r.width / 2);
        const dy = y - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, d / 140) * r.width * 0.075;
        moves.push([el, (dx / d) * reach, (dy / d) * reach]);
      }
      for (const [el, ex, ey] of moves) {
        el.style.setProperty("--ex", `${ex.toFixed(1)}px`);
        el.style.setProperty("--ey", `${ey.toFixed(1)}px`);
      }
    };

    const onMove = (e: MouseEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(apply);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("dragover", onMove, { passive: true }); // a file on its way in
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("dragover", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  return null;
}
