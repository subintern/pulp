"use client";

import { useEffect } from "react";
import { useDesk, useKept } from "@/components/Desk";
import { Act, Layout, OpenWorkspace, PanelHead, useJob } from "@/components/Workspace";
import { Note, Segment } from "@/components/ui";
import { engine } from "@/lib/engine";
import { keepText, keptText } from "@/lib/keep";

const SAMPLE = `# Meeting notes

**Date:** today

## To do
- Send the contract
- Book the room

Write anything here.`;

export function CreateTool() {
  return <OpenWorkspace slug="create">{() => <Create />}</OpenWorkspace>;
}

function Create() {
  const desk = useDesk();
  const job = useJob();
  const [text, setText] = useKept("create.text", SAMPLE);
  const [style, setStyle] = useKept<"markdown" | "text">("create.style", "markdown");
  const [paper, setPaper] = useKept<"light" | "dark">("create.paper", "light");
  const written = text !== SAMPLE && text.trim() !== "";
  // phones let go of a tab in the background: its reload finds the text again
  useEffect(() => {
    const was = text === SAMPLE && keptText();
    if (was) setText(was);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => keepText(written ? text : ""), [text, written]);
  useEffect(() => {
    if (!written) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [written]);
  const run = () =>
    job.start(async (ctx) => {
      const bytes = await engine("write", { text, markdown: style === "markdown", dark: paper === "dark" }, ctx.signal);
      const title = /[^#*\s-].*/.exec(text)?.[0].replace(/[*#]/g, "").slice(0, 40).replace(/[^\p{L}\p{N} ]/gu, "").trim() || "document";
      desk.commit(new File([bytes as BlobPart], `${title}.pdf`, { type: "application/pdf" }), { slug: "create", edit: "create", from: [], title: "Your PDF is ready", note: text.includes("₹") ? "₹ is written as Rs, because the built-in font does not have it." : undefined });
    });
  return (
    <Layout
      stage={<textarea aria-label="Text of the PDF" className="block h-[46dvh] w-full resize-none bg-transparent p-5 text-[17px] leading-relaxed outline-offset-[-3px] lg:h-full lg:px-[max(28px,calc(50%-380px))] lg:py-9" value={text} onChange={(e) => setText(e.target.value)} spellCheck />}
      act={<Act job={job} label="Make the PDF" disabled={!text.trim()} why="Write something first." onRun={run} />}
    >
      <PanelHead slug="create" />
      <Segment label="Text" value={style} options={[{ value: "markdown", label: "With headings" }, { value: "text", label: "Plain" }]} onChange={setStyle} />
      {style === "markdown" && <Note># starts a heading, - starts a list, **two stars** make bold.</Note>}
      <Segment label="Paper" value={paper} options={[{ value: "light", label: "White" }, { value: "dark", label: "Dark" }]} onChange={setPaper} />
      {paper === "dark" && <Note>Every page is filled with dark colour, on paper too.</Note>}
    </Layout>
  );
}
