// Privacy risk scanner — PII detection over extracted PDF text.
// Ruleset ported from the reference site's PrivacyRiskScannerTool bundle:
// India-aware identifiers (Aadhaar/PAN/GST/IFSC), checksum-validated cards,
// context-gated bank account numbers, plus metadata findings and text too small
// to see. "Black out parts" and the CLI match with the same PATTERNS.

import { openDoc } from "@/lib/doc";
import { pageWords } from "@/lib/text";

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM";

export interface Finding {
  id: string;
  type: string;
  label: string;
  severity: Severity;
  value: string;
  context: string;
  /** the first page it stands on; null for hidden info */
  page: number | null;
  pages: number[];
  occurrences: number;
}

interface Pattern {
  label: string;
  severity: Severity;
  description: string;
  /** Match with text.matchAll(regex): card and Aadhaar numbers need more than a pattern (see Groups). */
  regex: RegExp;
  validate: (match: string, context: string) => boolean;
}

function luhn(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = parseInt(digits[i], 10);
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function supportedCardNumber(digits: string): boolean {
  return /^(?:4\d{12}(?:\d{3,6})?|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|508\d{13}|8[12]\d{14}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|6(?:011|5\d{2})\d{12}|(?:2131|1800|35\d{3})\d{11}|6\d{15})$/.test(
    digits
  );
}

const TURN = "0123456789123406789523401789563401289567401239567859876043216598710432765982104387659321049876543210";
const SHIFT = "01234567891576283094580379614289160435279453126870428657390127938064157046913258";

/** Verhoeff: the last digit of an Aadhaar number checks the others. */
function verhoeff(digits: string): boolean {
  let c = 0;
  for (let i = 0; i < digits.length; i++) c = +TURN[c * 10 + +SHIFT[(i % 8) * 10 + +digits[digits.length - 1 - i]]];
  return c === 0;
}

/** Digits with nothing but spaces or dashes between them. */
const ROW = /\b\d+(?:[\s\u2010-\u2014-]{1,3}\d+)*\b/g;

/**
 * Numbers in a table stand beside other numbers with only a space between, so a plain pattern
 * swallows the neighbour and misses both. This one tries every stretch of whole groups in a row
 * of digits. `fits` gets the digits, the sizes of the groups ("4 4 4") and whether the stretch
 * is the whole row. Places that `other` matches are left to it.
 */
class Groups extends RegExp {
  constructor(private fits: (digits: string, sizes: string, alone: boolean) => boolean, private other?: RegExp) {
    super(ROW);
  }

  override [Symbol.matchAll](text: string) {
    const out: RegExpExecArray[] = [];
    const taken = this.other ? [...text.matchAll(this.other)] : [];
    for (const row of text.matchAll(ROW)) {
      const groups = [...row[0].matchAll(/\d+/g)];
      let past = 0;
      for (let i = 0; i < groups.length; i++) {
        let digits = "";
        let sizes = "";
        let end = 0;
        for (let j = i; j < groups.length && digits.length < 19; j++) {
          digits += groups[j][0];
          sizes += (sizes && " ") + groups[j][0].length;
          if (this.fits(digits, sizes, i === 0 && j === groups.length - 1)) end = groups[j].index + groups[j][0].length;
        }
        if (end <= past) continue;
        past = end;
        const [from, to] = [row.index + groups[i].index, row.index + end];
        if (taken.some((t) => t.index < to && from < t.index + t[0].length)) continue;
        out.push(Object.assign([text.slice(from, to)] as [string], { index: from, input: text }));
      }
    }
    return out.values();
  }
}

const CARD = new Groups(
  (digits, sizes, alone) =>
    digits.length >= 13 && digits.length <= 19 && (alone || /^(?:\d+|4 4 4 4(?: 3)?|4 6 [45]|1(?: 1)+)$/.test(sizes)) && supportedCardNumber(digits) && luhn(digits)
);

// Beside other numbers the check digit decides. Alone, a number that only looks like one counts too.
// Three years in a table heading (2023 2024 2025) are neither.
const AADHAAR = new Groups(
  (digits, sizes, alone) => /^[2-9]\d{11}$/.test(digits) && !/^(?:20\d\d){3}$/.test(digits) && (/^(?:12|4 4 4|4 8|8 4)$/.test(sizes) ? alone || verhoeff(digits) : /^1(?: 1)+$/.test(sizes) && verhoeff(digits)),
  CARD
);

const CELL: Record<string, string> = { A: "[A-Z]", 9: "\\d", "*": "[A-Z\\d]", P: "[A-PR-WY-Z]", 1: "[1-9]" };

/** A code by its shape (A letter, 9 digit, * either), written whole or one letter per box as on bank forms. */
function code(shape: string): RegExp {
  const cells = [...shape].map((c) => CELL[c] ?? c);
  return new RegExp(`\\b${cells.join("")}\\b|(?<!\\S)${cells.join("\\s{1,3}")}(?!\\S)`, "g");
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const GAP = "[\\s./,\\u2010-\\u2014-]{1,3}";
const DATE = `${DAY}${GAP}(?:\\d{1,2}|${MONTH})${GAP}\\d{2,4}|${MONTH}\\s+${DAY},?\\s+\\d{2,4}|\\d{4}${GAP}\\d{1,2}${GAP}\\d{1,2}|\\d(?:\\s{0,3}\\d){7}`;

export const PATTERNS: Record<string, Pattern> = {
  AADHAAR: {
    label: "Aadhaar Number",
    severity: "CRITICAL",
    description: "12-digit Aadhaar UID — national identity number",
    regex: AADHAAR,
    validate: () => true,
  },
  PAN: {
    label: "PAN Number",
    severity: "CRITICAL",
    description: "Permanent Account Number — Indian tax identifier",
    regex: code("AAAAA9999A"),
    validate: () => true,
  },
  PASSPORT: {
    label: "Passport Number",
    severity: "CRITICAL",
    description: "Indian passport number",
    regex: new RegExp(`\\b[A-PR-WY-Z][1-9]\\d\\s\\d{5}\\b|${code("P1999999").source}`, "g"),
    validate: () => true,
  },
  CREDIT_CARD: {
    label: "Credit / Debit Card",
    severity: "CRITICAL",
    description: "Payment card number — Luhn-validated",
    regex: CARD,
    validate: () => true,
  },
  BANK_ACCOUNT: {
    label: "Bank Account Number",
    severity: "CRITICAL",
    description: "Bank account number detected near banking keywords",
    // Written in groups it counts only right after its name, and not when it starts with a date. This
    // comes first, or a number of nine digits would end before its next group.
    regex:
      /(?<!\d)(?=\d)(?<=\b(?:account|a\/c|acct?|ac\s*no)\b\D{0,25})(?!\d{1,2}[\s-]\d{1,2}[\s-]\d{2,4}(?!\d)|\d{4}-\d\d-\d\d)\d(?:[\s-]{0,3}\d){8,17}(?![-.,/]?\d)|\b(?:\d{1,6}-)*\d{9,18}(?:-\d{1,6})*\b/gi,
    validate: (_m, ctx) =>
      /account|a\/c|acc\.?|bank|saving|current|neft|rtgs|imps|ifsc/i.test(ctx),
  },
  EMAIL: {
    label: "Email Address",
    severity: "HIGH",
    description: "Email address — personal contact information",
    regex: /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g,
    validate: (m) => m.includes("@"),
  },
  PHONE: {
    label: "Phone Number",
    severity: "HIGH",
    description: "Mobile or landline number (India-aware)",
    // people write 98480 12345 as often as 9848012345; then landlines (040-23456789),
    // any number with a country code, and one digit per box
    regex:
      /(?<!\d)(?:\+91[\s-]?|91[\s-]?|0)?[6-9](?:\d{4}[\s-]?\d{5}|\d{2}[\s-]?\d{3}[\s-]?\d{4}|\d{3}[\s-]?\d{3}[\s-]?\d{3})(?!\d)|(?<!\d)0(?:[1-8]\d\)?[\s-]{1,3}\d{4}[\s-]?\d{4}|[1-8]\d{2}\)?[\s-]{1,3}\d{3}[\s-]?\d{4}|[1-8]\d{3}\)?[\s-]{1,3}\d{3}[\s-]?\d{3})(?!\d)|\+[1-9](?:[\s()-]{0,2}\d){7,14}(?!\d)|(?<!\S)(?<!\d\s{1,3})[6-9](?:\s{1,3}\d){9}(?!\S|\s{1,3}\d)/g,
    validate: () => true,
  },
  IFSC: {
    label: "IFSC Code",
    severity: "HIGH",
    description: "Indian Financial System Code — bank branch identifier",
    regex: code("AAAA0******"),
    validate: () => true,
  },
  GST: {
    label: "GST Number",
    severity: "HIGH",
    description: "Goods & Services Tax Identification Number",
    regex: code("99AAAAA9999A*Z*"),
    validate: () => true,
  },
  URL: {
    label: "Embedded URL",
    severity: "MEDIUM",
    description: "Hyperlink — may expose tracking links or internal services",
    regex: /https?:\/\/[^\s<>"')\]]+/g,
    validate: () => true,
  },
  IP_ADDRESS: {
    label: "IP Address",
    severity: "MEDIUM",
    description: "IPv4 address — may reveal network or server details",
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g,
    validate: (m) => !m.startsWith("0.") && m !== "0.0.0.0",
  },
  DATE_OF_BIRTH: {
    label: "Date of Birth",
    severity: "MEDIUM",
    description: "DOB pattern — personal biographical data",
    regex: new RegExp(`\\b(?:d\\.?o\\.?b\\.?|(?:date\\s*of\\s*birth|birth\\s*date)|born\\s+on)\\s*(?:\\([^)]{0,20}\\)\\s*)?[\\s*:.\\u2010-\\u2014-]{0,5}(?:${DATE})(?!\\d)`, "gi"),
    validate: () => true,
  },
};

function excerpt(text: string, index: number, length: number, pad = 90): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  const slice = text.slice(start, end).replace(/\n+/g, " ").replace(/\s+/g, " ");
  return (start > 0 ? "…" : "") + slice + (end < text.length ? "…" : "");
}

/** The author, app, dates and whatever else a PDF says about itself, out of pdf.js getMetadata(). */
export function hiddenInfo({ info, metadata }: { info: unknown; metadata: { get(name: string): unknown } | null }): Record<string, string> {
  const { Custom, ...rest } = info as Record<string, unknown>;
  const all: Record<string, unknown> = { ...rest, ...(Custom as Record<string, unknown> | undefined) };
  const by = [metadata?.get("dc:creator") ?? []].flat().join(", ");
  if (by && by !== all.Author) all["Author (XMP)"] = by;
  return Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v === "string" && v)) as Record<string, string>;
}

/** What a page holds outside its text: typed form fields, comments, the address behind a link. */
export function heldTexts(annotations: Record<string, any>[]): string[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  return annotations.flatMap((a) => {
    // the name of a field stands in for the label printed beside it
    const name = String(a.alternativeText || a.fieldName || "").split(".").at(-1)!.replace(/\[\d+\]/g, "");
    const typed = a.fieldType === "Btn" || !a.fieldValue ? "" : `${name}: ${[a.fieldValue].flat().join(", ")}`;
    return [typed, a.contentsObj?.str, a.titleObj?.str, a.url ?? a.unsafeUrl].filter((t): t is string => !!t?.trim());
  });
}

/** Lower than this many points nobody sees the letters. */
export const TINY = 0.5;

export interface ScanPage {
  page: number;
  text: string;
  held: string[];
  /** letters too small to see */
  tiny: number;
}

/** pdf.js says these about the file format, not the file about its owner. */
const FORMAT = ["PDFFormatVersion", "Language", "EncryptFilterName"];

export interface Scan {
  findings: Finding[];
  /** pages with next to no text: a picture or a blank page, so nothing was checked there */
  unread: number[];
}

export function check(pages: ScanPage[], info: Record<string, string>): Scan {
  const findings: Finding[] = [];
  for (const [field, value] of Object.entries(info)) {
    if (FORMAT.includes(field)) continue;
    findings.push({
      id: `meta_${field}`,
      type: "METADATA",
      label: `Metadata · ${field}`,
      severity: field.startsWith("Author") ? "HIGH" : "MEDIUM",
      value,
      context: `Document metadata "${field}" = "${value}"`,
      page: null,
      pages: [],
      occurrences: 1,
    });
  }
  const seen = new Map<string, Finding>();
  for (const { page, text, held, tiny } of pages) {
    if (tiny >= 10) {
      findings.push({
        id: `invis_p${page}`,
        type: "INVISIBLE_TEXT",
        label: "Tiny text",
        severity: "HIGH",
        value: `${tiny} letters too small to see`,
        context: `Page ${page} has text less than ${TINY} points high.`,
        page,
        pages: [page],
        occurrences: 1,
      });
    }
    for (const [type, pattern] of Object.entries(PATTERNS)) {
      for (const part of [text, ...held]) {
        for (const m of part.matchAll(pattern.regex)) {
          const value = m[0].replace(/\s+/g, " ").trim();
          const context = excerpt(part, m.index, m[0].length);
          if (!pattern.validate(value, context)) continue;
          const key = `${type}::${value.replace(/[\s-]/g, "").toLowerCase()}`;
          const known = seen.get(key);
          if (known) {
            known.occurrences++;
            if (!known.pages.includes(page)) known.pages.push(page);
            continue;
          }
          const finding: Finding = { id: `${type}_${findings.length}`, type, label: pattern.label, severity: pattern.severity, value, context, page, pages: [page], occurrences: 1 };
          seen.set(key, finding);
          findings.push(finding);
        }
      }
    }
  }
  const order: Severity[] = ["CRITICAL", "HIGH", "MEDIUM"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { findings, unread: pages.filter((p) => p.text.replace(/\s/g, "").length < 20).map((p) => p.page) };
}

export async function scanPdf(file: File, onProgress: (pct: number) => void): Promise<Scan> {
  const doc = await openDoc(file);
  const info = await doc.getMetadata().then(hiddenInfo).catch((): Record<string, string> => ({})); // metadata read failure is non-fatal
  const pages: ScanPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const { text, pieces } = await pageWords(file, n);
    let tiny = 0;
    for (const p of pieces) if (Math.hypot(p.up[0] * width, p.up[1] * height) < TINY) tiny += p.str.trim().length;
    pages.push({ page: n, text, held: heldTexts(await page.getAnnotations()), tiny });
    onProgress(Math.round((n / doc.numPages) * 100));
  }
  return check(pages, info);
}
