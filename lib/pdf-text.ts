// The engine that changes and removes real text inside a PDF (engine/README.md).
// Loaded only by the two tools that need it.

import { workerClient } from "@/lib/worker-client";

/** Words found outside the page text; `place` reads "in a link on page 3". */
export interface Place {
  term: string;
  place: string;
}

export interface TextLine {
  id: number;
  text: string;
  /** x0, y0, x1, y1 in points on the page as shown */
  rect: [number, number, number, number];
  size: number;
  font: string;
  /** why the engine cannot change it */
  blocked: string | null;
}

interface TextJobs {
  /** pages count from 0 here */
  lines: { in: { bytes: Uint8Array; page: number }; out: TextLine[] };
  edit: {
    in: { bytes: Uint8Array; edits: { page: number; index: number; text: string }[] };
    out: { bytes: Uint8Array; report: { edits: { page: number; id: number; otherFonts: { font: string; chars: string }[] }[] } };
  };
  remove: { in: { bytes: Uint8Array; areas: { page: number; rects: [number, number, number, number][] }[]; terms: string[] }; out: { bytes: Uint8Array; report: { cleared?: Place[] } } };
  /** which terms any object of a PDF still holds outside the page text; whole words, terms under three letters are not looked for */
  left: { in: { bytes: Uint8Array; terms: string[] }; out: Place[] };
}

export const { call: pdfText, warm: warmPdfText } = workerClient<TextJobs>(() => new Worker("/pdf-text/worker.js", { type: "module" }));
