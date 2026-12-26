"use client";

import { useEffect, useRef, useState, type TouchEvent as Touching } from "react";

/**
 * Touch fallback for HTML5 drag-and-drop reordering (which doesn't fire on
 * touch devices). Long-press (~250ms) lifts an item, moving the finger live-
 * reorders, lifting the finger drops. Items must spread `bind(i)` and the
 * move handler receives (from, to) indices.
 *
 * Mouse drag-and-drop is untouched — these handlers only respond to touch.
 * Scroll suppression uses a native non-passive document listener because
 * React's synthetic touchmove is passive (preventDefault is a no-op there).
 */
export function useTouchReorder(onMove: (from: number, to: number) => void) {
  const [lifted, setLifted] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<number | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  useEffect(() => {
    if (lifted === null) return;
    const onTouchMove = (e: TouchEvent) => {
      if (current.current === null) return;
      e.preventDefault(); // we're dragging, not scrolling
      const t = e.touches[0];
      const el = document
        .elementFromPoint(t.clientX, t.clientY)
        ?.closest("[data-reorder-idx]") as HTMLElement | null;
      if (!el) return;
      const over = parseInt(el.dataset.reorderIdx!, 10);
      if (over !== current.current) {
        onMoveRef.current(current.current, over);
        current.current = over;
        setLifted(over);
      }
    };
    const end = () => {
      current.current = null;
      setLifted(null);
    };
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [lifted]);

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
