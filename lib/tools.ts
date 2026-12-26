import type { Metadata } from "next";
import type { IconName } from "@/components/icon-paths";

export type Kind = "pdf" | "image" | "word" | "excel" | "csv" | "other";

export type Group = "smaller" | "join" | "pages" | "convert" | "protect" | "read";

export const GROUPS: { id: Group; name: string }[] = [
  { id: "smaller", name: "Make it smaller" },
  { id: "join", name: "Join and split" },
  { id: "pages", name: "Fix the pages" },
  { id: "convert", name: "Convert" },
  { id: "protect", name: "Protect and share" },
  { id: "read", name: "Read and check" },
];

export interface Tool {
  slug: string;
  name: string;
  /** one sentence for search engines and the empty tool page */
  about: string;
  group: Group;
  icon: IconName;
  /** words people type for this, besides the ones in the name */
  words: string;
  /** file kinds the tool opens; empty = needs no file */
  accepts: Kind[];
  /** works on the whole list of files, not only the open one */
  many?: boolean;
  /** can work on a PDF that still has its password or edit lock */
  opensLocked?: boolean;
}

const PDF: Kind[] = ["pdf"];
const ANY: Kind[] = ["pdf", "image", "word", "excel", "csv", "other"];

// Common tools come first inside each group.
export const TOOLS: Tool[] = [
  { slug: "compress", name: "Make a PDF smaller", about: "Pick a quality, or name the size it has to fit.", group: "smaller", icon: "shrink", accepts: PDF, words: "compress compressed reduce size shrink small light mb kb email mail gmail attach attachment upload limit big large heavy optimise optimize" },
  { slug: "workflow", name: "Do several steps at once", about: "Line up steps such as shrink, number and stamp, then run them together.", group: "smaller", icon: "list-checks", accepts: PDF, words: "workflow pipeline batch chain automate preset email ready steps together flatten a4 resize strip" },

  { slug: "merge", name: "Join PDFs", about: "Put several PDFs and photos into one file, in the order you want.", group: "join", icon: "combine", accepts: ["pdf", "image"], many: true, words: "merge combine join together append add stitch bind one file several multiple put" },
  { slug: "split", name: "Split a PDF", about: "Cut between pages, or pull out the pages you need.", group: "join", icon: "scissors", accepts: PDF, words: "split separate cut divide extract pages pull out range part parts save one page break" },

  { slug: "organize", name: "Move, turn or delete pages", about: "Drag pages into order, turn the sideways ones and drop the rest.", group: "pages", icon: "layout-grid", accepts: PDF, words: "organize organise reorder rearrange order sort delete remove page pages move rotate turn sideways" },
  { slug: "sign", name: "Sign or stamp", about: "Draw, type or add a picture of your signature and drop it on the page.", group: "pages", icon: "signature", accepts: PDF, words: "sign signing signature draw esign autograph initials stamp seal logo picture image approve contract" },
  { slug: "rotate", name: "Turn every page", about: "Turn the whole PDF a quarter, half or three-quarter turn.", group: "pages", icon: "rotate-cw", accepts: PDF, words: "rotate rotation sideways upside down landscape portrait flip" },
  { slug: "page-numbers", name: "Add page numbers", about: "Print a number at the foot of every page.", group: "pages", icon: "hash", accepts: PDF, words: "number numbers numbering count bates paginate" },
  { slug: "edit-text", name: "Change the text", about: "Click a line and type over it.", group: "pages", icon: "type", accepts: PDF, words: "edit text typo correct fix change word words write modify type" },
  { slug: "header-footer", name: "Add a header or footer", about: "Print a line of text, the page number or the date on every page.", group: "pages", icon: "panel-top", accepts: PDF, words: "header footer top bottom date title name" },
  { slug: "watermark", name: "Stamp a watermark", about: "Print faint text across every page.", group: "pages", icon: "stamp", accepts: PDF, words: "watermark stamp confidential draft copy overlay logo" },
  { slug: "crop", name: "Trim the margins", about: "Hide the same strip along the edges of every page.", group: "pages", icon: "crop", accepts: PDF, words: "crop trim margin margins border white space edges cut" },
  { slug: "invert", name: "Swap light and dark", about: "Turn black on white into white on black.", group: "pages", icon: "contrast", accepts: PDF, words: "invert dark mode night negative colours colors grayscale greyscale black white" },

  { slug: "images-to-pdf", name: "Photos to PDF", about: "Put photos into one PDF, one per page.", group: "convert", icon: "image", accepts: ["image"], many: true, words: "image images photo photos picture pictures jpg jpeg png webp heic iphone screenshot convert to pdf make" },
  { slug: "pdf-to-images", name: "PDF to JPG or PNG", about: "Save every page as a picture.", group: "convert", icon: "images", accepts: PDF, opensLocked: true, words: "jpg jpeg png image images photo picture export save as screenshot convert pages" },
  { slug: "word-to-pdf", name: "Word to PDF", about: "Turn a .docx into a PDF you can still select text in.", group: "convert", icon: "file-text", accepts: ["word"], words: "word doc docx document microsoft office convert" },
  { slug: "pdf-to-word", name: "PDF to Word", about: "Get the text into a .docx you can edit.", group: "convert", icon: "file-type", accepts: PDF, opensLocked: true, words: "word doc docx editable document microsoft office convert" },
  { slug: "excel-to-pdf", name: "Excel to PDF", about: "Print the first sheet as a table.", group: "convert", icon: "sheet", accepts: ["excel"], words: "excel xls xlsx spreadsheet sheet table office convert" },
  { slug: "pdf-to-excel", name: "PDF to Excel", about: "Pull the rows into a spreadsheet, one sheet per page.", group: "convert", icon: "table", accepts: PDF, opensLocked: true, words: "excel xls xlsx spreadsheet table tables rows bank statement csv convert" },
  { slug: "scan", name: "Photos to a clean scan", about: "Brighten phone photos of paper and put each on an A4 page.", group: "convert", icon: "scan-line", accepts: ["image"], many: true, words: "scan scanner photo photos camera paper document receipt phone picture jpg clean black white heic" },
  { slug: "csv-to-pdf", name: "CSV to PDF", about: "Print a CSV as a table.", group: "convert", icon: "clipboard-list", accepts: ["csv"], words: "csv table data rows convert comma" },
  { slug: "create", name: "Write a new PDF", about: "Type or paste text and save it as a PDF.", group: "convert", icon: "pen-line", accepts: [], words: "create new blank write type markdown text note notes letter md txt" },

  { slug: "encrypt", name: "Add a password", about: "Require a password to open the PDF in a reader.", group: "protect", icon: "lock", accepts: PDF, words: "encrypt password protect lock secure security private secret" },
  { slug: "unlock", name: "Remove a password", about: "Enter the password once and get a copy that opens without it.", group: "protect", icon: "lock-open", accepts: PDF, opensLocked: true, words: "unlock decrypt remove password open locked forgot restriction permission" },
  { slug: "redact", name: "Black out parts", about: "Switched off for now: text could stay in the saved file. We are repairing it.", group: "protect", icon: "eraser", accepts: PDF, words: "find redact black out blackout hide cover censor remove erase name number sensitive delete text" },
  { slug: "privacy-scan", name: "Find private details", about: "Looks for Indian ID, bank and phone numbers, card numbers and emails before you share.", group: "protect", icon: "shield-alert", accepts: PDF, opensLocked: true, words: "privacy scan pii private personal details aadhaar pan card gst bank phone email sensitive check before sharing" },
  { slug: "inspect", name: "Remove hidden info", about: "See the author, app and dates stored in the file, and clear them.", group: "protect", icon: "info", accepts: PDF, words: "metadata inspect properties author title date hidden info information strip clean remove anonymous" },
  { slug: "share", name: "Send to another device", about: "Goes straight from this browser to the other one.", group: "protect", icon: "send", accepts: ANY, opensLocked: true, words: "share send transfer device phone laptop airdrop peer friend" },

  { slug: "ocr", name: "Read text from a scan", about: "Turns pictures of English text into text you can copy.", group: "read", icon: "scan-text", accepts: PDF, opensLocked: true, words: "ocr scan scanned recognise recognize text read copy photo" },
  { slug: "extract-text", name: "Copy the text out", about: "The words in the PDF as plain text, but not words inside pictures.", group: "read", icon: "copy", accepts: PDF, opensLocked: true, words: "extract text copy txt plain words read get out" },
  { slug: "compare", name: "Compare two PDFs", about: "Shows the sentences that were added or removed.", group: "read", icon: "git-compare", accepts: PDF, many: true, opensLocked: true, words: "compare diff difference differences changes changed versions contract two" },
  { slug: "repair", name: "Fix a broken PDF", about: "Rebuilds a file that will not open.", group: "read", icon: "wrench", accepts: PDF, opensLocked: true, words: "repair fix broken damaged corrupt corrupted recover error open wont" },
  { slug: "fingerprint", name: "Check a file's fingerprint", about: "SHA-256 and SHA-1, to prove two files are the same.", group: "read", icon: "fingerprint", accepts: ANY, opensLocked: true, words: "fingerprint hash sha sha256 sha1 checksum verify same identical" },
];

const BY_SLUG = new Map(TOOLS.map((t) => [t.slug, t]));

export function tool(slug: string): Tool {
  const t = BY_SLUG.get(slug);
  if (!t) throw new Error(`no tool "${slug}"`);
  return t;
}

export function toolMetadata(slug: string): Metadata {
  const t = tool(slug);
  const description = slug === "share" ? t.about : `${t.about} Runs in your browser: the file never leaves your device.`;
  return { title: `${t.name} · pulp`, description, openGraph: { title: `${t.name} · pulp`, description } };
}

// --- search -----------------------------------------------------------------

/** Things people look for that pulp does not do, with the closest tool. */
const MISSING: { words: string[]; say: string; slug: string; why: string }[] = [
  { words: ["fill", "form", "forms", "checkbox"], say: "pulp can’t fill in form fields yet.", slug: "edit-text", why: "You can change text that is already on the page:" },
  { words: ["highlight", "annotate", "comment", "comments", "draw", "note"], say: "pulp can’t highlight or comment yet.", slug: "edit-text", why: "The closest is changing the text itself:" },
  { words: ["translate", "translation", "language"], say: "pulp can’t translate.", slug: "extract-text", why: "Copy the text out, then paste it into a translator:" },
  { words: ["summary", "summarise", "summarize", "ai", "chat", "ask"], say: "pulp can’t summarise.", slug: "extract-text", why: "Copy the text out and use it where you like:" },
  { words: ["searchable"], say: "pulp can’t make a scan searchable yet.", slug: "ocr", why: "You can get its text as a separate file:" },
  { words: ["handwriting", "handwritten"], say: "pulp can’t read handwriting.", slug: "ocr", why: "It reads printed English:" },
  { words: ["powerpoint", "ppt", "pptx", "slides", "slide", "presentation"], say: "pulp can’t open or make PowerPoint files.", slug: "pdf-to-images", why: "You can save the pages as pictures and place them on slides:" },
];

const SKIP = new Set("a an the my to of in on for from with and or is it this that i me how do can want need pdf pdfs file files make into please get some".split(" "));

function near(a: string, b: string): boolean {
  // one typo: a single insert, delete, swap or replace
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const ra = a.slice(i);
  const rb = b.slice(i);
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1) || (ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

function wordScore(q: string, words: string[]): number {
  let best = 0;
  for (const w of words) {
    if (w === q) return 10;
    if (q.length >= 2 && w.startsWith(q)) best = Math.max(best, 6);
    else if (q.length >= 4 && q.startsWith(w) && w.length >= 4) best = Math.max(best, 5);
    else if (q.length >= 5 && near(q, w)) best = Math.max(best, 4);
  }
  return best;
}

const INDEX = TOOLS.map((t) => ({
  tool: t,
  name: `${t.name} ${t.slug.replace(/-/g, " ")}`.toLowerCase().split(/[^a-z0-9]+/),
  words: t.words.split(" "),
}));

export interface Found {
  tools: Tool[];
  /** `at`: its place in the list; a tool that is clearly meant comes before it */
  missing?: { say: string; why: string; tool: Tool; at: number };
}

/** Plain-word search: every meaningful word has to say something about the tool. */
export function searchTools(query: string): Found {
  const all = query.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (!all.length) return { tools: TOOLS };
  const meant = all.filter((w) => !SKIP.has(w));
  const terms = meant.length ? meant : all;
  const gap = MISSING.find((m) => terms.some((t) => m.words.includes(t) || (t.length >= 6 && m.words.some((w) => w.startsWith(t)))));
  // “pdf to word” and “word to pdf” name the same things: the order says which one is meant
  const said = all.join(" ");
  const from = /\bpdfs? (?:in)?to (?!.*\bpdf\b)/.test(said);
  const into = /\b(?:in)?to (?:an? )?pdf\b/.test(said);
  const scored = INDEX.map(({ tool: t, name, words }) => {
    let score = 0;
    let hits = 0;
    for (const term of terms) {
      const s = Math.max(wordScore(term, name) * 1.5, wordScore(term, words));
      if (s) hits++;
      score += s;
    }
    if ((from && t.slug.startsWith("pdf-to-")) || (into && t.slug.endsWith("-to-pdf"))) score *= 2;
    const named = name.includes(terms[0]) || (terms.length > 1 && terms.every((w) => name.includes(w) || words.includes(w)));
    return { t, score: score * (hits / terms.length), hits, named };
  }).filter((r) => r.hits > 0);
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  const tools = scored.filter((r) => r.score >= top * 0.45).slice(0, 8).map((r) => r.t);
  if (gap) return { tools: tools.filter((t) => t.slug !== gap.slug), missing: { say: gap.say, why: gap.why, tool: tool(gap.slug), at: scored[0]?.named && scored[0].t.slug !== gap.slug ? 1 : 0 } };
  return { tools };
}
