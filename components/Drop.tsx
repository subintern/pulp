"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Bot from "./Bot";
import { useDesk } from "./Desk";
import { Icon } from "./ui";
import { kindOf, KIND_NAME } from "@/lib/files";

/** The place to put a file. sumi eats it while it is being read. */
export function Drop({ title, children, button = "Choose a file", big, level = 1 }: { title: ReactNode; children?: ReactNode; button?: string; big?: boolean; level?: 1 | 2 }) {
  const { arrival, dragging, pick } = useDesk();
  const host = useRef<HTMLSpanElement>(null);
  const paper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!arrival || !paper.current || !host.current) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = host.current.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height * 0.62];
    const lift = Math.min(arrival.y, y) - 60;
    paper.current.animate(
      [
        { transform: `translate(${arrival.x}px, ${arrival.y}px) rotate(-6deg)`, opacity: 1 },
        { transform: `translate(${(arrival.x + x) / 2}px, ${lift}px) rotate(5deg) scale(.82)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${x}px, ${y}px) rotate(0deg) scale(.12)`, opacity: 0.9 },
      ],
      { duration: 420, easing: "cubic-bezier(.4,0,.5,1)", fill: "both" }
    );
  }, [arrival]);

  const label = arrival ? kindOf(new File([], arrival.name)) : "pdf";
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="drop dither" data-tint="yellow" data-over={dragging} data-drop style={big ? { minHeight: "min(470px, 60dvh)" } : undefined}>
      <span ref={host} className="host" data-gulp={arrival ? "" : undefined}>
        <Bot tint="yellow" size={big ? 116 : 84} mood={arrival ? "work" : "idle"} />
      </span>
      <Heading className="font-display text-[clamp(30px,5.4vw,52px)] font-bold leading-[1.05] tracking-[-0.025em]">
        {arrival ? `Reading ${arrival.name.length > 26 ? "your file" : arrival.name}` : dragging ? "Let go" : title}
      </Heading>
      {children}
      <button className="btn-primary" style={{ height: 52, padding: "0 28px", fontSize: 16.5 }} onClick={pick} disabled={!!arrival}>
        <Icon name="upload" size={19} />
        {button}
      </button>
      {arrival && (
        <div ref={paper} className="paper" aria-hidden="true">
          {label === "pdf" ? "PDF" : KIND_NAME[label].split(" ")[0]}
        </div>
      )}
    </div>
  );
}
