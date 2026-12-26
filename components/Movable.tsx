"use client";

import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Icon } from "./ui";

export interface Place {
  x: number;
  y: number;
  /** width as a fraction of the page; only for things that can be resized */
  w?: number;
}

/**
 * Something on the page you can drag, by its middle. It clicks to the centre
 * line when close. With `onResize` it gets a corner to pull.
 */
export function Movable({ at, onMove, onRemove, resize, label, children, style }: { at: Place; onMove: (p: Place) => void; onRemove?: () => void; resize?: boolean; label: string; children: ReactNode; style?: CSSProperties }) {
  const start = useRef<{ px: number; py: number; at: Place; page: DOMRect; pull: boolean } | null>(null);
  const down = (e: PointerEvent<HTMLElement>, pull: boolean) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    (e.currentTarget.closest<HTMLElement>("[data-movable]") as HTMLElement).focus({ preventScroll: true });
    start.current = { px: e.clientX, py: e.clientY, at, page: e.currentTarget.closest(".sheet")!.getBoundingClientRect(), pull };
  };
  const move = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const dx = (e.clientX - s.px) / s.page.width;
    const dy = (e.clientY - s.py) / s.page.height;
    if (s.pull) return onMove({ ...s.at, w: Math.min(0.9, Math.max(0.05, (s.at.w ?? 0.2) + dx * 2)) });
    let x = Math.min(0.99, Math.max(0.01, s.at.x + dx));
    if (Math.abs(x - 0.5) < 0.012) x = 0.5;
    onMove({ ...s.at, x, y: Math.min(0.99, Math.max(0.01, s.at.y + dy)) });
  };
  const up = () => (start.current = null);
  return (
    <div
      data-movable
      className="movable"
      role="group"
      aria-label={`${label}, move with the arrow keys${resize ? ", resize with + and −" : ""}`}
      tabIndex={0}
      style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, width: at.w ? `${at.w * 100}%` : undefined, ...style }}
      onClick={(e) => e.stopPropagation()} // the end of a drag is not a click on the page
      onPointerDown={(e) => down(e, false)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (d) {
          e.preventDefault();
          e.stopPropagation();
          const by = e.shiftKey ? 0.03 : 0.005;
          onMove({ ...at, x: Math.min(0.99, Math.max(0.01, at.x + d[0] * by)), y: Math.min(0.99, Math.max(0.01, at.y + d[1] * by)) });
        }
        const grow = { "+": 0.01, "=": 0.01, "-": -0.01 }[e.key];
        if (grow && resize && !e.metaKey && !e.ctrlKey) onMove({ ...at, w: Math.min(0.9, Math.max(0.05, (at.w ?? 0.2) + grow)) });
        if ((e.key === "Delete" || e.key === "Backspace") && onRemove) onRemove();
      }}
    >
      {children}
      {resize && <span className="movable-corner" onPointerDown={(e) => down(e, true)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />}
      {onRemove && (
        <button className="movable-x" aria-label={`Remove ${label}`} onPointerDown={(e) => e.stopPropagation()} onClick={onRemove}>
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );
}
