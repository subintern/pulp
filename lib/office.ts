// Lazy-loaded office-conversion libraries (from CDN, only when a converter
// tool actually runs) + a shared "rasterize a DOM element into a PDF" helper.
//
// As with OCR: only the *library code* comes from the CDN. Your file bytes are
// read and converted entirely on-device — nothing is uploaded. These tools do
// need a network connection the first time (to fetch the library); the rest of
// pulp works fully offline.

import { loadScript } from "@/lib/cdn";
import { LETTERS } from "@/lib/letters";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const loadHtml2canvas = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", "html2canvas", "sha256-6H5VB5QyLldKH9oMFUmjxw2uWpPZETQXpCkBaDjquMs=");
export const loadJsPdf = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js", "jspdf", "sha256-hbosw/+FiiD6Sf5uRXvshj6kC1Wp83JeWKlA5i9vYaQ=");
export const loadXLSX = () =>
  loadScript<any>(
    "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
    "XLSX",
    "sha256-zAFRMKqFIefwiPiImOupSczcv7ON8L0Sm0S3Jzw6b0E="
  );
export const loadDocx = () =>
  loadScript<any>("https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js", "docx", "sha256-AtVo0gPAGArzdgm89f9sCRnSIPkzqIyoluugVWoI+q0=");

const loadJSZip = () => loadScript<any>("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", "JSZip", "sha256-rMfkFFWoB2W1/Zx+4bgHim0WC7vKRVrq6FTeZclH1Z4=");

// Both libraries publish window.docx. loadScript keeps each result by URL.
export async function loadDocxPreview() {
  await loadJSZip();
  return loadScript<any>("https://cdn.jsdelivr.net/npm/docx-preview@0.3.5/dist/docx-preview.min.js", "docx", "sha256-zwIBvGFRUu/Tlcph+IeApdGtEu3apYPUWrDE5AW5j9w=");
}

// Marks for "number of this page" and "number of pages": codes no text uses.
const PAGE = "\ufdd0";
const PAGES = "\ufdd1";

/**
 * A Word file stores the page number that was printed last, and docx-preview
 * repeats it on every page. Put a mark in its place in headers and footers;
 * pagesToPdf fills it in page by page.
 */
export async function markPageNumbers(data: ArrayBuffer): Promise<ArrayBuffer> {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const markOf = (code: string | null) => (/^\s*PAGE\b/i.test(code ?? "") ? PAGE : /^\s*NUMPAGES\b/i.test(code ?? "") ? PAGES : "");
  const zip = await (await loadJSZip()).loadAsync(data);
  let found = false;
  for (const part of zip.file(/^word\/(header|footer)\d*\.xml$/)) {
    const xml = new DOMParser().parseFromString(await part.async("string"), "application/xml");
    const write = (el: Element, text: string) => {
      el.textContent = text;
      found = true;
    };
    // a field is begin, its code, separate, the stored number, end
    const open: { code: string; shown: boolean; done: boolean }[] = [];
    for (const el of [...xml.getElementsByTagNameNS(W, "*")]) {
      const field = open.at(-1);
      if (el.localName === "fldSimple") {
        const mark = markOf(el.getAttributeNS(W, "instr"));
        if (mark) [...el.getElementsByTagNameNS(W, "t")].forEach((t, i) => write(t, i ? "" : mark));
      } else if (el.localName === "fldChar") {
        const type = el.getAttributeNS(W, "fldCharType");
        if (type === "begin") open.push({ code: "", shown: false, done: false });
        else if (type === "separate" && field) field.shown = true;
        else if (type === "end" && open.pop() && markOf(field!.code) && !field!.done) {
          // Google Docs stores no number at all
          const run = el.parentElement!;
          const made = xml.createElementNS(W, "w:r");
          const look = [...run.children].find((c) => c.localName === "rPr");
          if (look) made.append(look.cloneNode(true));
          write(made.appendChild(xml.createElementNS(W, "w:t")), markOf(field!.code));
          run.before(made);
        }
      } else if (el.localName === "instrText" && field) field.code += el.textContent;
      else if (el.localName === "t" && field?.shown && markOf(field.code)) {
        write(el, field.done ? "" : markOf(field.code));
        field.done = true;
      }
    }
    zip.file(part.name, new XMLSerializer().serializeToString(xml));
  }
  return found ? zip.generateAsync({ type: "arraybuffer" }) : data;
}

interface TextRun {
  text: string;
  /** has letters the invisible text layer cannot hold */
  strange: boolean;
  x: number; // px, relative to the page element
  y: number;
  w: number;
  h: number;
}

const LETTER = new RegExp(`[${LETTERS}₹]`, "u");
const RUNS = new RegExp(`[${LETTERS}]+|₹+|[^${LETTERS}₹]+`, "gu");

/**
 * Collect the visible text of a page element as positioned line fragments,
 * using the live DOM layout (Range.getClientRects), so an invisible PDF text
 * layer can be placed exactly where the rasterized pixels are.
 */
function collectTextRuns(pageEl: HTMLElement, skip?: HTMLElement): TextRun[] {
  const pageRect = pageEl.getBoundingClientRect();
  const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const runs: TextRun[] = [];
  const oneLine = (node: Text, start: number, end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    return range.getClientRects().length <= 1;
  };
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const text = node.textContent ?? "";
    if (!text.trim() || skip?.contains(node)) continue;
    let start = 0;
    while (start < text.length) {
      // binary-search the longest prefix from `start` that stays on one line
      let lo = start + 1;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (oneLine(node, start, mid)) lo = mid;
        else hi = mid - 1;
      }
      for (const { 0: piece, index } of text.slice(start, lo).matchAll(RUNS)) {
        range.setStart(node, start + index);
        range.setEnd(node, start + index + piece.length);
        const r = range.getBoundingClientRect();
        if (piece.trim() && r.width > 0 && r.height > 0) {
          runs.push({ text: piece, strange: !LETTER.test(piece), x: r.left - pageRect.left, y: r.top - pageRect.top, w: r.width, h: r.height });
        }
      }
      start = lo;
    }
  }
  return runs;
}

interface Sheet {
  el: HTMLElement;
  /** Set the element up as this page. Returns the text on it. */
  show: (page: number, pages: number) => TextRun[];
}

/**
 * docx-preview starts a new page only where the file says so, and many files
 * do not. Cut a longer one at the height of its paper, between two lines, with
 * its header and footer on every page.
 */
function sheetsOf(el: HTMLElement): Sheet[] {
  const numbers: [Text, string][] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const { data } = n as Text;
    if (data.includes(PAGE) || data.includes(PAGES)) numbers.push([n as Text, data]);
  }
  const count = (page: number, pages: number) => {
    for (const [node, text] of numbers) node.data = text.replaceAll(PAGE, String(page)).replaceAll(PAGES, String(pages));
  };

  const paper = parseFloat(getComputedStyle(el).minHeight);
  const kids = [...el.children].filter((c) => !/^(header|footer)$/i.test(c.tagName));
  // a little too tall is one page of the file in another font: it stays whole
  if (!(paper > 0) || !kids.length || el.offsetHeight < paper * 1.2) {
    const show = (page: number, pages: number) => {
      count(page, pages);
      return collectTextRuns(el);
    };
    return [{ el, show }];
  }

  // `view` is a window as high as the paper leaves room for, `roll` moves behind it
  const view = document.createElement("div");
  const roll = document.createElement("div");
  view.style.cssText = "flex:none;overflow:hidden";
  roll.style.cssText = "position:relative;display:flex;flex-direction:column";
  kids[0].before(view);
  view.append(roll);
  roll.append(...kids);
  const full = roll.offsetHeight;
  const room = Math.max(paper / 4, paper - (el.offsetHeight - full));
  const top = roll.getBoundingClientRect().top;
  const place = (e: Element) => {
    const r = e.getBoundingClientRect();
    return { top: r.top - top, bottom: r.bottom - top };
  };
  const text = collectTextRuns(roll);
  // the boxes of tight lines overlap a little, the letters in them do not
  const whole = [...text.map((r) => ({ top: r.y + r.h * 0.15, bottom: r.y + r.h * 0.95 })), ...[...roll.querySelectorAll("img, svg")].map(place)];
  const blocks = [...roll.querySelectorAll<HTMLElement>(":scope > article > *")].map((block) => ({ block, ...place(block) }));

  const cuts = [0];
  for (let from = 0; full - from > room + 1; from = cuts.at(-1)!) {
    let cut = from + room;
    for (let hit: { top: number; bottom: number } | undefined; (hit = whole.find((b) => b.top > from && b.top < cut && b.bottom > cut)); ) cut = hit.top;
    cuts.push(cut > from + room / 10 ? cut : from + room);
  }
  return cuts.map((from, i) => {
    const to = cuts[i + 1] ?? full;
    return {
      el,
      show: (page, pages) => {
        count(page, pages);
        view.style.height = `${to - from}px`;
        view.style.marginBottom = `${room - (to - from)}px`;
        roll.style.top = `${-from}px`;
        // html2canvas passes over what is hidden, which keeps long files quick
        for (const b of blocks) b.block.style.visibility = b.bottom < from - room || b.top > to + room ? "hidden" : "";
        const [a, b] = [view.getBoundingClientRect(), el.getBoundingClientRect()];
        const here = text.filter((r) => r.y + r.h / 2 >= from && r.y + r.h / 2 < to);
        return [...collectTextRuns(el, view), ...here.map((r) => ({ ...r, x: r.x + a.left - b.left, y: r.y - from + a.top - b.top }))];
      },
    };
  });
}

/**
 * Rasterize a list of page elements (e.g. docx-preview's per-page <section>s)
 * into a PDF, each page sized to the element's real dimensions (CSS px → pt at
 * 0.75). Each page also gets an invisible text layer (PDF text rendering mode 3)
 * built from the same DOM layout, so the output is selectable, searchable, and
 * copyable. `lost` is the first letter that is only in the picture.
 */
export async function pagesToPdf(pages: HTMLElement[], onPage?: (done: number, total: number) => void): Promise<{ bytes: Uint8Array; lost?: string }> {
  if (!pages.length) throw new Error("nothing to render");
  const html2canvas = await loadHtml2canvas();
  const jspdf = await loadJsPdf();
  const PX_TO_PT = 0.75;
  let pdf: any = null;
  let lost: string | undefined;
  let rupee = false;
  const sheets = pages.flatMap(sheetsOf);
  for (const [i, { el, show }] of sheets.entries()) {
    onPage?.(i, sheets.length);
    const runs = show(i + 1, sheets.length);
    const wPt = el.offsetWidth * PX_TO_PT;
    const hPt = el.offsetHeight * PX_TO_PT;
    const orientation = wPt > hPt ? "landscape" : "portrait";
    if (!pdf) pdf = new jspdf.jsPDF({ unit: "pt", format: [wPt, hPt], orientation });
    else pdf.addPage([wPt, hPt], orientation);
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, wPt, hPt);
    for (const run of runs) {
      if (run.strange) {
        // the built-in font would store other letters in their place
        lost ??= /[\p{L}\p{N}\p{S}]/u.exec(run.text)?.[0];
        continue;
      }
      const sign = run.text[0] === "₹";
      if (sign && !rupee) {
        pdf.addFileToVFS("PulpRupee.ttf", (await import("@/lib/rupee")).REGULAR);
        pdf.addFont("PulpRupee.ttf", "PulpRupee", "normal");
        rupee = true;
      }
      pdf.setFont(sign ? "PulpRupee" : "helvetica");
      // font size from the line-box height; baseline ≈ 80% down the box
      const size = Math.max(4, run.h * PX_TO_PT * 0.85);
      pdf.setFontSize(size);
      // stretch glyphs to span the measured width so selection tracks the pixels
      const natural = pdf.getTextWidth(run.text);
      const targetW = run.w * PX_TO_PT;
      const horizontalScale = natural > 0 ? targetW / natural : 1;
      pdf.text(run.text, run.x * PX_TO_PT, (run.y + run.h * 0.8) * PX_TO_PT, {
        renderingMode: "invisible",
        horizontalScale,
      });
    }
  }
  return { bytes: new Uint8Array(pdf.output("arraybuffer")), lost };
}
