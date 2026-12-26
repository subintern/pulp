"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { Movable, type Place } from "@/components/Movable";
import { SignedNote } from "@/components/tools/EncryptTool";
import { OnePage } from "@/components/OnePage";
import { Pages, useObjectUrl } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Field, Icon, Note, Segment, Switch } from "@/components/ui";
import { fileId, type DocInfo } from "@/lib/files";
import { bytesOf, engine } from "@/lib/engine";

interface Spot extends Place {
  id: number;
  page: number; // from 0
  w: number;
  /** the signature it was already applied with: after undo it waits for the button or a change */
  used?: Blob;
}

interface Ink {
  png: Blob;
  /** width divided by height */
  ratio: number;
  /** the name it was written from */
  name?: string;
  /** the photo it came from, when that has no see-through parts of its own */
  photo?: File;
  /** the paper in that photo was taken out */
  bare?: boolean;
}

export function SignTool() {
  return <Workspace slug="sign">{({ file, info }) => (info ? <Sign key={file.name + file.size + file.lastModified} file={file} info={info} /> : <Layout stage={<Pages file={file} />}><PanelHead slug="sign" /></Layout>)}</Workspace>;
}

let nextSpot = 1;

function Sign({ file, info }: { file: File; info: DocInfo }) {
  const desk = useDesk();
  const job = useJob();
  const [how, setHow] = useKept<"draw" | "type" | "picture">("sign.how", "draw");
  const [ink, setInk] = useKept<Ink | null>("sign.ink", null);
  const [name, setName] = useKept("sign.name", "");
  const [every, setEvery] = useKept("sign.every", false);
  const [at, setAt] = useState(info.pages - 1);
  // kept with the file, so a new signature, undo and a detour find the marks where they were
  const [spots, setSpots] = useKept<Spot[]>(`sign.${fileId(file)}`, []);
  const url = useObjectUrl(ink?.png ?? null);
  const picture = useRef<HTMLInputElement>(null);

  // The first mark lands low on the page, where signatures go. One kept from before waits for a
  // click: what stands on the page is applied when the visitor leaves or saves.
  const has = ink !== null;
  const old = useRef(has);
  useEffect(() => {
    if (has && old.current) return;
    old.current = false;
    if (has) setSpots((s) => (s.length ? s : [{ id: nextSpot++, page: at, x: 0.7, y: 0.86, w: 0.28 }]));
    // only when there is something to place, not on every page turn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [has]);

  useEffect(() => {
    if (how !== "type") return;
    const now = name.trim();
    if (!now) return setInk(null);
    if (ink?.name === now) return;
    let live = true;
    void typed(now).then((i) => live && setInk(i && { ...i, name: now }));
    return () => {
      live = false;
    };
  }, [how, name, ink, setInk]);

  const room = has && !(every && spots.length);
  const add = (x: number, y: number) => setSpots((s) => [...s, { id: nextSpot++, page: at, x, y, w: s.at(-1)?.w ?? 0.28 }]);
  const place = (e: PointerEvent<HTMLElement>) => {
    if (!room) return;
    const r = e.currentTarget.getBoundingClientRect();
    add((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  /** The same mark on another page: as large on paper, and whole where the page is smaller. */
  const onPage = (s: Spot, page: number): Spot => {
    const [[w0, h0], [w, h]] = [info.sizes[s.page], info.sizes[page]];
    if (!ink || (w0 === w && h0 === h)) return { ...s, page };
    const wide = Math.min((s.w * w0) / w, 1, (h * ink.ratio) / w);
    const high = (wide * w) / ink.ratio / h;
    return { ...s, page, w: wide, x: Math.min(1 - wide / 2, Math.max(wide / 2, s.x)), y: Math.min(1 - high / 2, Math.max(high / 2, s.y)) };
  };
  const shown = every ? spots.slice(0, 1).map((s) => onPage(s, at)) : spots.filter((s) => s.page === at);

  const run = async (): Promise<File | false> => {
    let made = false as File | false;
    await job.start(async (ctx) => {
      const all = every ? info.sizes.map((_, page) => onPage(spots[0], page)) : spots;
      const bytes = await engine(
        "place",
        { bytes: await bytesOf(file), png: await bytesOf(ink!.png), spots: all.map((s) => ({ page: s.page, x: s.x, y: s.y, w: s.w, h: (s.w / ink!.ratio) * (info.sizes[s.page][0] / info.sizes[s.page][1]) })) },
        ctx.signal
      );
      const pages = new Set(all.map((s) => s.page)).size;
      const next = new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      setSpots((s) => s.map((x) => ({ ...x, used: ink!.png })));
      desk.commit(next, {
        slug: "sign",
        edit: "sign",
        title: pages === 1 ? `Placed on page ${all[0].page + 1}` : `Placed on ${pages} pages`,
      });
      made = next;
    });
    return made;
  };

  // leaving for another tool, or pressing Save, puts it on the page
  const { pending } = desk;
  const runRef = useRef(run);
  runRef.current = run;
  const placed = has && spots.length > 0;
  const waits = placed && spots.some((s) => s.used !== ink?.png);
  useEffect(() => {
    pending.current = waits ? () => runRef.current() : null;
  }, [waits, pending]);
  useEffect(() => () => void (pending.current = null), [pending]);

  const takePicture = (f: File, bare = false) =>
    void fromPicture(f, bare).then(
      (i) => (i ? setInk(i) : desk.toast("Nothing dark enough was found in that picture")),
      () => desk.toast("This browser can’t open that picture")
    );

  return (
    <Layout
      mode="flow"
      reading
      stage={
        <OnePage file={file} info={info} at={at} onAt={setAt} marks={(p) => every ? placed : spots.some((s) => s.page === p)}>
          {() => (
            <div className="absolute inset-0" style={{ cursor: room ? "copy" : undefined }} data-place onClick={place as unknown as React.MouseEventHandler}>
              {url &&
                shown.map((s) => (
                  <Movable
                    key={s.id}
                    at={s}
                    resize
                    label="your mark"
                    onMove={(p) => setSpots((all) => all.map((x) => (x.id === s.id ? { ...s, ...p, used: undefined } : x)))}
                    onRemove={every ? undefined : () => setSpots((all) => all.filter((x) => x.id !== s.id).map((x) => ({ ...x, used: undefined })))}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" draggable={false} className="pointer-events-none block w-full" />
                  </Movable>
                ))}
            </div>
          )}
        </OnePage>
      }
      act={<Act job={job} label="Put it on the page" disabled={!placed} why={has ? "Click the page where it should go." : how === "draw" ? "Draw it first." : how === "type" ? "Type your name first." : "Choose a picture first."} onRun={run} />}
    >
      <PanelHead slug="sign" />
      <SignedNote file={file} />
      <Segment
        label="How"
        showLabel={false}
        value={how}
        options={[
          { value: "draw", label: "Draw" },
          { value: "type", label: "Type" },
          { value: "picture", label: "Picture" },
        ]}
        onChange={(v) => {
          setHow(v);
          setInk(null);
        }}
      />
      {how === "draw" && <Pad ink={ink} onInk={setInk} />}
      {how === "type" && <Field label="Your name">{(id) => <input id={id} className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}</Field>}
      {how === "picture" && (
        <>
          <button className="btn w-full" onClick={() => picture.current?.click()}>
            <Icon name="image" size={18} />
            {has ? "Choose another picture" : "Choose a picture"}
          </button>
          <input
            ref={picture}
            type="file"
            accept="image/*"
            hidden
            data-ink
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) takePicture(f);
            }}
          />
          {ink?.photo && <Switch label="Take out the paper" checked={!!ink.bare} onChange={(v) => takePicture(ink.photo!, v)} />}
        </>
      )}
      {room && (
        // each further one stands a little higher, so that it does not hide the last
        <button className="btn w-full" onClick={() => add(0.7, Math.max(0.1, 0.86 - spots.filter((s) => s.page === at).length * 0.12))}>
          <Icon name="plus" size={18} />
          Add to this page
        </button>
      )}
      {has && info.pages > 1 && (
        <Switch
          label="On every page"
          checked={every}
          onChange={(v) => {
            setEvery(v);
            // the mark on the page in view is the one that goes on all of them
            setSpots((s) => s.toSorted((a, b) => (v ? Number(b.page === at) - Number(a.page === at) : 0)).map((x) => ({ ...x, used: undefined })));
          }}
        />
      )}
      <Note>
        {has && !every && (
          <>
            Drag it into place, pull the corner <span className="pointer-coarse:hidden">or press + and − </span>to resize, or click the page to add another.{" "}
          </>
        )}
        This puts a picture of your signature on the page. It is not a certified digital signature.
      </Note>
    </Layout>
  );
}

/** Cut a canvas down to what was drawn on it. */
async function trimmed(canvas: HTMLCanvasElement): Promise<Ink | null> {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  let [l, t, r, b] = [width, height, 0, 0];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) {
        l = Math.min(l, x);
        r = Math.max(r, x);
        t = Math.min(t, y);
        b = Math.max(b, y);
      }
  if (r <= l || b <= t) return null;
  const out = document.createElement("canvas");
  out.width = r - l + 9;
  out.height = b - t + 9;
  out.getContext("2d")!.drawImage(canvas, 4 - l, 4 - t);
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  out.toBlob(resolve, "image/png");
  const png = await promise;
  return png && { png, ratio: out.width / out.height };
}

const PEN = "#12245c";

async function typed(name: string): Promise<Ink | null> {
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d")!;
  const font = "150px 'Snell Roundhand', 'Segoe Script', 'Brush Script MT', 'Dancing Script', cursive";
  g.font = font;
  canvas.width = Math.min(4000, g.measureText(name).width + 160);
  canvas.height = 340;
  g.font = font; // resizing a canvas clears its settings
  g.fillStyle = PEN;
  g.fillText(name, 80, 210);
  return trimmed(canvas);
}

async function fromPicture(file: File, bare: boolean): Promise<Ink | null> {
  const { readable } = await import("@/lib/heic");
  const bmp = await createImageBitmap(await readable(file));
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * k));
  canvas.height = Math.max(1, Math.round(bmp.height * k));
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const img = g.getImageData(0, 0, canvas.width, canvas.height);
  let photo: File | undefined = file;
  for (let i = 3; i < img.data.length; i += 4)
    if (img.data[i] < 255) {
      photo = undefined;
      break;
    }
  if (photo && bare) {
    g.putImageData(withoutPaper(img), 0, 0);
    const ink = await trimmed(canvas);
    return ink && { ...ink, photo, bare };
  }
  const { promise, resolve, reject } = Promise.withResolvers<Blob>();
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("empty"))), "image/png");
  return { png: await promise, ratio: canvas.width / canvas.height, photo };
}

/** Keep what is clearly darker than the paper around it, so shadows on the paper go too. */
function withoutPaper(img: ImageData): ImageData {
  const { width, height, data } = img;
  const cell = Math.max(8, Math.ceil(Math.max(width, height) / 24));
  const [cols, rows] = [Math.ceil(width / cell), Math.ceil(height / cell)];
  const light = (i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  // the paper in each cell: brighter than nine in ten of its pixels
  const paper = Array.from({ length: cols * rows }, (_, c) => {
    const seen: number[] = [];
    const [x0, y0] = [(c % cols) * cell, Math.floor(c / cols) * cell];
    for (let y = y0; y < Math.min(height, y0 + cell); y += 2) for (let x = x0; x < Math.min(width, x0 + cell); x += 2) seen.push(light((y * width + x) * 4));
    return seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.9)];
  });
  for (let y = 0; y < height; y++) {
    const v = Math.min(rows - 1, Math.max(0, y / cell - 0.5));
    const [r, fy] = [Math.floor(v), v % 1];
    const below = Math.min(rows - 1, r + 1) * cols;
    for (let x = 0; x < width; x++) {
      const u = Math.min(cols - 1, Math.max(0, x / cell - 0.5));
      const [c, fx] = [Math.floor(u), u % 1];
      const right = Math.min(cols - 1, c + 1);
      const around = (paper[r * cols + c] * (1 - fx) + paper[r * cols + right] * fx) * (1 - fy) + (paper[below + c] * (1 - fx) + paper[below + right] * fx) * fy;
      const i = (y * width + x) * 4;
      data[i + 3] = 255 * Math.min(1, Math.max(0, (0.82 - light(i) / Math.max(1, around)) / 0.22));
    }
  }
  return img;
}

/** A place to sign with a finger, pen or mouse. Fast strokes come out thinner. */
function Pad({ ink, onInk }: { ink: Ink | null; onInk: (i: Ink | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // the one finger or pen that draws; `len`: how far it has moved
  const last = useRef<{ id: number; x: number; y: number; w: number; t: number; len: number } | null>(null);
  const [drawn, setDrawn] = useState(false);

  // a signature kept from before stands on the pad again, so more strokes add to it
  useEffect(() => {
    if (!ink) return;
    let live = true;
    void createImageBitmap(ink.png).then((bmp) => {
      if (!live) return;
      const k = Math.min(1, 1040 / bmp.width, 460 / bmp.height);
      ref.current!.getContext("2d")!.drawImage(bmp, Math.round((1040 - bmp.width * k) / 2), Math.round((460 - bmp.height * k) / 2), bmp.width * k, bmp.height * k);
    });
    return () => {
      live = false;
    };
    // only when the pad appears: later ink was drawn on it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    const k = ref.current!.width / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    // a palm or second finger does not cut into a stroke; a hand that only rests gives way, and always to a pen
    if (last.current && last.current.len > 30 && e.pointerType !== "pen") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = { ...at(e), id: e.pointerId, w: 7, t: e.timeStamp, len: 0 };
    setDrawn(true);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const g = ref.current!.getContext("2d")!;
    g.strokeStyle = PEN;
    g.lineCap = g.lineJoin = "round";
    for (const step of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
      const from = last.current;
      if (from?.id !== e.pointerId) return;
      const p = at(step);
      const far = Math.hypot(p.x - from.x, p.y - from.y);
      if (far < 2) continue;
      const speed = far / Math.max(1, step.timeStamp - from.t);
      const w = from.w * 0.75 + Math.max(3.2, 9 - speed * 1.1) * 0.25;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(from.x, from.y);
      g.lineTo(p.x, p.y);
      g.stroke();
      last.current = { ...p, id: from.id, w, t: step.timeStamp, len: from.len + far };
    }
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    const p = last.current;
    if (p?.id !== e.pointerId) return;
    last.current = null;
    if (!p.len) {
      // a tap is a dot
      const g = ref.current!.getContext("2d")!;
      g.fillStyle = PEN;
      g.beginPath();
      g.arc(p.x, p.y, 3.4, 0, 7);
      g.fill();
    }
    void trimmed(ref.current!).then(onInk);
  };
  return (
    <div>
      <div className="relative">
        <canvas
          ref={ref}
          width={1040}
          height={460}
          className="pad"
          role="img"
          aria-label="Draw your signature here"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        {!drawn && !ink && <span className="pointer-events-none absolute inset-0 grid place-items-center text-[15px] text-[#6b675f]">Sign here</span>}
        {(drawn || ink) && (
          <button
            className="btn btn-tight absolute bottom-2 right-2"
            style={{ height: 40 }}
            onClick={() => {
              ref.current!.getContext("2d")!.clearRect(0, 0, 1040, 460);
              setDrawn(false);
              onInk(null);
            }}
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
