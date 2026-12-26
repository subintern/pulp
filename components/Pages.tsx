"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useInfo } from "./Desk";
import { Hits, SelectionBar, Words } from "./Reader";
import { Icon } from "./ui";
import { fileId, kindOf } from "@/lib/files";

/** One page, drawn only while it is near the screen. */
export function Sheet({
  file,
  page,
  size,
  children,
  style,
  select,
}: {
  file: File;
  page: number;
  size: [number, number];
  children?: ReactNode;
  style?: CSSProperties;
  /** lay selectable text over the page */
  select?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [blank, setBlank] = useState(true);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "500px" });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let live = true;
    const show = (src: HTMLCanvasElement) => {
      const c = canvas.current;
      if (!c || !live) return;
      c.width = src.width;
      c.height = src.height;
      c.getContext("2d")!.drawImage(src, 0, 0);
      setBlank(false);
    };
    const px = box.current!.clientWidth * Math.min(2, devicePixelRatio);
    import("@/lib/doc").then(async (m) => {
      const hit = m.cachedPage(file, page, px);
      if (hit) return show(hit);
      const drawn = await m.drawPage(file, page, px, () => live).catch(() => null);
      if (drawn) show(drawn);
    });
    return () => {
      live = false;
    };
  }, [near, file, page]);

  return (
    <div ref={box} className="sheet" data-blank={blank || undefined} style={{ aspectRatio: `${size[0]} / ${size[1]}`, ...style }}>
      <canvas ref={canvas} role="img" aria-label={`Page ${page}`} width={1} height={1} />
      {select && <Words file={file} page={page} size={size} near={near} />}
      <Hits file={file} page={page} />
      {children}
    </div>
  );
}

/** The whole document, to read or to preview a change on. */
export function Pages({ file, over, select }: { file: File; select?: boolean; over?: (page: number, size: [number, number], total: number) => ReactNode }) {
  const info = useInfo(file);
  if (kindOf(file) === "image") return <Picture key={fileId(file)} file={file} />;
  if (!info) return <Waiting />;
  if (info.locked) return <Empty icon="lock" text="This PDF needs its password." />;
  if (info.broken) return <Empty text="This PDF does not open. It may be damaged." />;
  return (
    <div className="pages">
      {select && <SelectionBar />}
      {info.sizes.map((size, i) => (
        <figure key={i} style={{ "--r": size[0] / size[1] } as CSSProperties}>
          <Sheet file={file} page={i + 1} size={size} select={select}>
            {over?.(i + 1, size, info.pages)}
          </Sheet>
          {info.pages > 1 && (
            <figcaption>
              {i + 1} of {info.pages}
            </figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

export function Empty({ text, icon = "file" }: { text: string; icon?: "file" | "lock" }) {
  return (
    <div className="grid h-full min-h-[34dvh] place-items-center p-6">
      <div className="grid justify-items-center gap-3 text-center text-muted-foreground">
        <Icon name={icon} size={42} />
        <p className="max-w-[34ch] text-[15.5px]">{text}</p>
      </div>
    </div>
  );
}

function Waiting() {
  return (
    <div className="pages" aria-busy="true">
      <figure style={{ "--r": 0.77 } as CSSProperties}>
        <div className="sheet opacity-60" style={{ aspectRatio: 0.77 }} />
      </figure>
    </div>
  );
}

export function useObjectUrl(file: Blob | null): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return setUrl(undefined);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

export function Picture({ file }: { file: File }) {
  const url = useObjectUrl(file);
  const [failed, setFailed] = useState(false);
  return (
    <div className="grid h-full min-h-[34dvh] place-items-center p-5">
      {failed ? (
        <p className="max-w-[34ch] text-center text-[15px] text-muted-foreground">No preview for {file.name} in this browser.</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        url && <img src={url} alt={file.name} onError={() => setFailed(true)} className="max-h-[44dvh] max-w-full rounded-lg shadow-md lg:max-h-[calc(100dvh-140px)]" />
      )}
    </div>
  );
}
