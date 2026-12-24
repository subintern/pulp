"use client";

import { useRef, useState, type PointerEvent } from "react";
import { useDesk } from "@/components/Desk";
import { OnePage } from "@/components/OnePage";
import { Pages } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note } from "@/components/ui";
import type { DocInfo } from "@/lib/files";
import { bytesOf, engine } from "@/lib/engine";
import { pagePictures } from "@/lib/raster";

/** Fractions of the page, so a box fits at any scale. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function RedactTool() {
  return <Workspace slug="redact">{({ file, info }) => (info ? <Redact file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="redact" /></Layout>)}</Workspace>;
}

function Redact({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const job = useJob();
  const [at, setAt] = useState(0);
  const [boxes, setBoxes] = useState<Record<number, Box[]>>({});
  const [drawing, setDrawing] = useState<Box | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const total = Object.values(boxes).reduce((n, b) => n + b.length, 0);

  const point = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const a = from.current;
    if (!a) return;
    const b = point(e);
    setDrawing({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  };
  const up = () => {
    if (drawing && drawing.w > 0.004 && drawing.h > 0.004) setBoxes((b) => ({ ...b, [at]: [...(b[at] ?? []), drawing] }));
    from.current = null;
    setDrawing(null);
  };

  const run = () =>
    job.start(async (ctx) => {
      const covered = Object.keys(boxes).map(Number).filter((p) => boxes[p].length).sort((a, b) => a - b);
      const pictures = await pagePictures(file, ctx, {
        scale: 3,
        quality: 0.95,
        pages: covered.map((p) => p + 1),
        label: "Blacking out",
        paint: (canvas, page) => {
          const g = canvas.getContext("2d")!;
          g.fillStyle = "#000";
          for (const b of boxes[page - 1]) g.fillRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height);
        },
      });
      const bytes = await engine(
        "assemble",
        { source: await bytesOf(file), pages: info.sizes.map((_, i) => (covered.includes(i) ? pictures[covered.indexOf(i)] : { copy: i })) },
        ctx.signal
      );
      desk.commit(new File([bytes as BlobPart], file.name, { type: "application/pdf" }), { slug: "redact", edit: "redact", title: `${total} ${total === 1 ? "area" : "areas"} blacked out for good` });
    });

  const undoLast = () => setBoxes((b) => ({ ...b, [at]: (b[at] ?? []).slice(0, -1) }));
  return (
    <Layout
      mode="flow"
      stage={
        <OnePage file={file} info={info} at={at} onAt={setAt} marks={(p) => !!boxes[p]?.length}>
          {() => (
            <div
              className="absolute inset-0 cursor-crosshair"
              style={{ touchAction: "none" }}
              data-draw
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                from.current = point(e);
              }}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              {[...(boxes[at] ?? []), ...(drawing ? [drawing] : [])].map((b, i) => (
                <span key={i} className="absolute bg-black" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}>
                  {b !== drawing && b.w > 0.03 && (
                    <button
                      className="absolute -right-3 -top-3 grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-white/50 bg-black text-white before:absolute before:-inset-2"
                      aria-label="Remove this box"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => setBoxes((all) => ({ ...all, [at]: all[at].filter((_, j) => j !== i) }))}
                    >
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </OnePage>
      }
      act={<Act job={job} label={total ? `Black out ${total} ${total === 1 ? "area" : "areas"}` : "Black out"} disabled={!total} why="Drag over something on the page." onRun={run} />}
    >
      <PanelHead slug="redact" />
      <Note>Drag over names, numbers or pictures. What is under a box is deleted from the file, and that page becomes a picture. Other pages keep their text.</Note>
      {(boxes[at]?.length ?? 0) > 0 && (
        <div className="flex gap-2">
          <button className="btn" onClick={undoLast}>Remove the last box</button>
        </div>
      )}
    </Layout>
  );
}
