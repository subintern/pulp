"use client";

import { useRef } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { TileButton } from "@/components/PageDeck";
import { useObjectUrl } from "@/components/Pages";
import { Act, Layout, PanelHead, useJob, Workspace } from "@/components/Workspace";
import { Icon, Note, Picks } from "@/components/ui";
import { baseName, fileId, kindOf } from "@/lib/files";
import { engine } from "@/lib/engine";
import { useTouchReorder } from "@/lib/use-touch-reorder";

const LOOKS = {
  enhance: { title: "Brighter", hint: "Keeps the colours", gray: false, brightness: 1.12, contrast: 1.48 },
  grayscale: { title: "Grey", hint: "Good for forms and letters", gray: true, brightness: 1.08, contrast: 1.58 },
  bw: { title: "Black and white", hint: "Strong contrast, like a photocopy", gray: true, brightness: 1.3, contrast: 1.95 },
  original: { title: "As it is", hint: undefined, gray: false, brightness: 1, contrast: 1 },
} as const;
type LookName = keyof typeof LOOKS;

export function ImagesToPdfTool() {
  return <Workspace slug="images-to-pdf">{() => <Photos slug="images-to-pdf" />}</Workspace>;
}

export function ScanTool() {
  return <Workspace slug="scan">{() => <Photos slug="scan" />}</Workspace>;
}

function Photos({ slug }: { slug: "images-to-pdf" | "scan" }) {
  const desk = useDesk();
  const { setFiles, toast } = desk;
  const files = desk.files.filter((f) => kindOf(f) === "image");
  const others = desk.files.filter((f) => kindOf(f) !== "image");
  const job = useJob();
  const drag = useRef<number | null>(null);
  const [look, setLook] = useKept<LookName>("scan.look", "enhance");
  const scan = slug === "scan";
  const { gray, brightness, contrast } = LOOKS[look];
  const filter = scan ? `${gray ? "grayscale(1) " : ""}brightness(${brightness}) contrast(${contrast})` : undefined;

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= files.length) return;
    const next = [...files];
    next.splice(to, 0, ...next.splice(from, 1));
    setFiles([...next, ...others]);
  };
  const { bind, lifted } = useTouchReorder(move);
  const remove = (i: number) => {
    const before = desk.files;
    setFiles([...files.filter((_, j) => j !== i), ...others]);
    toast(`Took out ${files[i].name}`, { label: "Undo", run: () => setFiles(before) });
  };
  const run = () =>
    job.start(async (ctx) => {
      ctx.progress("Making the PDF", 0);
      const bytes = await engine("photos", { files, scan: scan ? { gray, brightness, contrast } : undefined }, ctx.signal, (d, t) => ctx.progress(`Photo ${d} of ${t}`, d / t));
      desk.commit(new File([bytes as BlobPart], `${baseName(files[0].name)}.pdf`, { type: "application/pdf" }), {
        slug,
        edit: slug,
        from: files,
        title: files.length > 1 ? `${files.length} photos in one PDF` : "Your photo is a PDF",
      });
    });

  return (
    <Layout
      mode="flow"
      stage={
        <div className="grid-pages" inert={job.running}>
          {files.map((f, i) => (
            <div
              key={fileId(f)}
              className="tile"
              data-lift={lifted === i}
              draggable
              onDragStart={() => (drag.current = i)}
              onDragEnter={() => {
                if (drag.current === null) return;
                move(drag.current, i);
                drag.current = i;
              }}
              onDragOver={(e) => drag.current !== null && e.preventDefault()}
              onDragEnd={() => (drag.current = null)}
              {...bind(i)}
            >
              <Thumb file={f} filter={filter} />
              <div className="tile-foot">
                <span className="min-w-0 truncate text-muted-foreground">{i + 1}</span>
                <span className="-mr-2 flex">
                  <TileButton icon="arrow-left" label={`Move ${f.name} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)} />
                  <TileButton icon="arrow-right" label={`Move ${f.name} later`} disabled={i === files.length - 1} onClick={() => move(i, i + 1)} />
                  <TileButton icon="trash-2" label={`Take out ${f.name}`} disabled={files.length === 1} onClick={() => remove(i)} />
                </span>
              </div>
            </div>
          ))}
          <button className="tile place-items-center !justify-center text-muted-foreground" style={{ minHeight: 150, borderStyle: "dashed", borderColor: "hsl(var(--border))" }} onClick={desk.pick}>
            <span className="grid justify-items-center gap-2 text-[15px] font-medium">
              <Icon name="plus" size={26} />
              Add photos
            </span>
          </button>
        </div>
      }
      act={<Act job={job} label={files.length > 1 ? `Make a PDF from ${files.length} photos` : "Make the PDF"} disabled={!files.length} onRun={run} />}
    >
      <PanelHead slug={slug} />
      {scan ? (
        <>
          <Picks label="Look" value={look} options={(Object.keys(LOOKS) as LookName[]).map((k) => ({ value: k, title: LOOKS[k].title, hint: LOOKS[k].hint }))} onChange={setLook} />
          {look !== "original" && <Note>Pencil, pale stamps and light print can vanish. Look at each page before you send it.</Note>}
        </>
      ) : (
        <Note>Each photo gets its own page. Drag them into order.</Note>
      )}
    </Layout>
  );
}

function Thumb({ file, filter }: { file: File; filter?: string }) {
  const url = useObjectUrl(file);
  return (
    <div className="grid place-items-center overflow-hidden" style={{ aspectRatio: 0.9 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt={file.name} draggable={false} className="max-h-full max-w-full rounded-lg shadow-sm" style={{ filter }} />}
    </div>
  );
}
