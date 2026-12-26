// Built-in workflow presets — ordered op pipelines with sensible defaults.
// (Same idea as the reference site's saved pipelines, re-expressed here.)

import type { WorkflowStep } from "@/lib/ops";

export interface WorkflowPreset {
  id: string;
  label: string;
  blurb: string;
  steps: WorkflowStep[];
}

export const PRESETS: WorkflowPreset[] = [
  {
    id: "email-ready",
    label: "Email Ready",
    blurb: "shrink, number the pages, then strip document info",
    steps: [
      { opId: "compress", params: { level: "medium" } },
      { opId: "pageNumbers" },
      { opId: "stripMetadata" },
    ],
  },
  {
    id: "confidential",
    label: "Confidential",
    blurb: "diagonal CONFIDENTIAL stamp, flatten, strip metadata",
    steps: [
      { opId: "watermark", params: { text: "CONFIDENTIAL", opacity: 0.3 } },
      { opId: "flatten" },
      { opId: "stripMetadata" },
    ],
  },
  {
    id: "archive",
    label: "Archive",
    blurb: "flatten, compress hard, then strip document info",
    steps: [
      { opId: "flatten" },
      { opId: "compress", params: { level: "heavy" } },
      { opId: "stripMetadata" },
    ],
  },
  {
    id: "draft",
    label: "Draft Review",
    blurb: "DRAFT watermark + page numbers",
    steps: [
      { opId: "watermark", params: { text: "DRAFT", opacity: 0.12 } },
      { opId: "pageNumbers" },
    ],
  },
  {
    id: "standardize-a4",
    label: "Standardize A4",
    blurb: "fit every page onto A4, then add page numbers",
    steps: [{ opId: "resizeA4" }, { opId: "pageNumbers" }],
  },
];
