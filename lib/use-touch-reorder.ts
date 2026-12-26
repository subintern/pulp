"use client";

import { useEffect, useRef, useState, type TouchEvent as Touching } from "react";
import { flushSync } from "react-dom";

/** This close to the top or bottom, in pixels, the list scrolls along. */
const EDGE = 70;

/**
 * Touch fallback for HTML5 drag-and-drop reordering (which doesn't fire on
 * touch devices). Long-press (~250ms) lifts an item, moving the finger live-
 * reorders, lifting the finger drops. Items must spread `bind(i)` and the
 * move handler receives (from, to) indices; it returns false when the item
 * stays where it is until the drop. `onEnd` gets the index of the dropped item,
 * or null when the drag was broken off.
 *
 * Mouse drag-and-drop is untouched — these handlers only respond to touch.
 * Scroll suppression uses a native non-passive document listener because
 * React's synthetic touchmove is passive (preventDefault is a no-op there).
 */
export function useTouchReorder(onMove: (from: number, to: number) => boolean | void, onEnd?: (at: number | null) => void) {
  const [lifted, setLifted] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<number | null>(null);
  const latest = useRef({ onMove, onEnd });
  latest.current = { onMove, onEnd };

  const dragging = lifted !== null;
  useEffect(() => {
    if (!dragging) return;
    // on a wide screen the stage scrolls, else the page does, under the bar with the main button
    const stage = matchMedia("(min-width: 1024px)").matches ? document.querySelector(".stage") : null;
    const { top, bottom } = stage?.getBoundingClientRect() ?? { top: 0, bottom: document.querySelector(".act")?.getBoundingClientRect().top ?? innerHeight };
    let finger: { x: number; y: number } | null = null;
    const follow = () => {
      const from = current.current;
      if (!finger || from === null) return;
      const el = document.elementFromPoint(finger.x, Math.min(finger.y, bottom - 1))?.closest<HTMLElement>("[data-reorder-idx]");
      if (!el) return;
      const over = Number(el.dataset.reorderIdx);
      // drawn at once: the next look at what is under the finger needs the new order
      flushSync(() => {
        if (latest.current.onMove(from, over) === false) return;
        current.current = over;
        setLifted(over);
      });
    };
    const scroll = () => {
      const past = finger ? Math.min(0, finger.y - top - EDGE) + Math.max(0, finger.y - bottom + EDGE) : 0;
      if (past) {
        (stage ?? window).scrollBy({ top: Math.max(-EDGE, Math.min(EDGE, past)) / 5, behavior: "instant" });
        follow();
      }
      frame = requestAnimationFrame(scroll);
    };
    let frame = requestAnimationFrame(scroll);
    const onTouchMove = (e: TouchEvent) => {
      if (current.current === null) return;
      e.preventDefault(); // we're dragging, not scrolling
      finger = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      follow();
    };
    const end = (e: TouchEvent) => {
      latest.current.onEnd?.(e.type === "touchend" ? current.current : null);
      current.current = null;
      setLifted(null);
    };
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [dragging]);

  const letGo = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  const bind = (i: number) => ({
    "data-reorder-idx": i,
    onTouchStart: (e: Touching) => {
      letGo();
      if (e.touches.length > 1) return; // two fingers zoom
      timer.current = setTimeout(() => {
        current.current = i;
        setLifted(i);
        if (navigator.vibrate) navigator.vibrate(10);
      }, 250);
    },
    onTouchMove: () => {
      // finger moved before the long-press completed → it's a scroll
      if (current.current === null) letGo();
    },
    onTouchEnd: letGo,
    onTouchCancel: letGo,
  });

  return { bind, lifted };
}
