// The engine that changes real text inside a PDF (engine/README.md).
// Loaded only by "Change the text".

import { workerClient } from "@/lib/worker-client";

export interface TextLine {
  id: number;
  text: string;
  /** x0, y0, x1, y1 in points on the page as shown */
  rect: [number, number, number, number];
  size: number;
  font: string;
  /** why the engine cannot change it */
  blocked: string | null;
  /** written, but invisible on the page */
  hidden: boolean;
}

interface TextJobs {
  /** pages count from 0 here */
  lines: { in: { bytes: Uint8Array; page: number }; out: TextLine[] };
  edit: {
    in: { bytes: Uint8Array; edits: { page: number; index: number; text: string }[] };
    out: { bytes: Uint8Array; report: { edits: { page: number; id: number; otherFonts: { font: string; chars: string }[] }[]; /** old words the file still has outside its pages */ left: string[] } };
  };
}

export const { call: pdfText } = workerClient<TextJobs>(() => new Worker("/pdf-text/worker.js", { type: "module" }));
