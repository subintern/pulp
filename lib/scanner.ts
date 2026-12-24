// Privacy risk scanner — PII detection over extracted PDF text.
// Ruleset ported from the reference site's PrivacyRiskScannerTool bundle:
// India-aware identifiers (Aadhaar/PAN/GST/IFSC), Luhn-validated cards,
// context-gated bank account numbers, plus metadata findings and an
// invisible-text-layer heuristic (glyph height < 0.5 in the text transform).

import { loadPdfjs } from "./pdf";

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM";

export interface Finding {
  id: string;
  type: string;
  label: string;
  severity: Severity;
  value: string;
  context: string;
  page: number | null;
  occurrences: number;
}

interface Pattern {
  label: string;
  severity: Severity;
  description: string;
  regex: RegExp;
  validate: (match: string, context: string) => boolean;
}

function luhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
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

function supportedCardNumber(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  return /^(?:4\d{12}(?:\d{3,6})?|5[1-5]\d{14}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|6(?:011|5\d{2})\d{12}|(?:2131|1800|35\d{3})\d{11}|6\d{15})$/.test(
    digits
  );
}

export const PATTERNS: Record<string, Pattern> = {
  AADHAAR: {
    label: "Aadhaar Number",
    severity: "CRITICAL",
    description: "12-digit Aadhaar UID — national identity number",
    // The edge guards prevent a 12-digit window inside a longer, separated
    // number (notably a payment card) from being reported as Aadhaar.
    regex: /(?<!\d)(?<!\d[\s-])\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b(?![\s-]?\d)/g,
    validate: (m) => m.replace(/[\s-]/g, "").length === 12,
  },
  PAN: {
    label: "PAN Number",
    severity: "CRITICAL",
    description: "Permanent Account Number — Indian tax identifier",
    regex: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g,
    validate: () => true,
  },
  PASSPORT: {
    label: "Passport Number",
    severity: "CRITICAL",
    description: "Indian passport number",
    regex: /\b[A-PR-WY-Z][1-9]\d\s?\d{4}[1-9]\b/g,
    validate: () => true,
  },
  CREDIT_CARD: {
    label: "Credit / Debit Card",
    severity: "CRITICAL",
    description: "Payment card number — Luhn-validated",
    // Match card candidates with optional spaces or hyphens, then keep the
    // existing supported-network and Luhn checks in validation.
    regex: /(?<!\d)\b(?:\d[\s-]?){12,18}\d\b(?![\s-]?\d)/g,
    validate: (m) => supportedCardNumber(m) && luhn(m),
  },
  BANK_ACCOUNT: {
    label: "Bank Account Number",
    severity: "CRITICAL",
    description: "Bank account number detected near banking keywords",
    regex: /\b\d{9,18}\b/g,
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
    // people write 98480 12345 as often as 9848012345
    regex: /(?<!\d)(?:\+91[\s-]?|91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g,
    validate: (m) => m.replace(/\D/g, "").length >= 10,
  },
  IFSC: {
    label: "IFSC Code",
    severity: "HIGH",
    description: "Indian Financial System Code — bank branch identifier",
    regex: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g,
    validate: () => true,
  },
  GST: {
    label: "GST Number",
    severity: "HIGH",
    description: "Goods & Services Tax Identification Number",
    regex: /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g,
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
    regex:
      /\b(?:d\.?o\.?b\.?|date\s+of\s+birth|born\s+on|dob)\s*[:-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{2,4})/gi,
    validate: () => true,
  },
};

function excerpt(text: string, index: number, length: number, pad = 90): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  const slice = text.slice(start, end).replace(/\n+/g, " ").replace(/\s+/g, " ");
  return (start > 0 ? "…" : "") + slice + (end < text.length ? "…" : "");
}

const METADATA_FIELDS = [
  "Author",
  "Creator",
  "Producer",
  "Keywords",
  "Subject",
  "Title",
  "ModDate",
  "CreationDate",
] as const;

export async function scanPdf(
  file: File,
  onProgress: (pct: number) => void
): Promise<{ findings: Finding[]; metadata: Record<string, string>; pageCount: number }> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: await file.arrayBuffer(),
    useSystemFonts: true,
  }).promise;
  const pageCount = doc.numPages;
  const findings: Finding[] = [];
  let metadata: Record<string, string> = {};

  try {
    const { info } = await doc.getMetadata();
    const meta = info as Record<string, unknown>;
    metadata = Object.fromEntries(
      Object.entries(meta).filter(([, v]) => typeof v === "string" && v)
    ) as Record<string, string>;
    for (const field of METADATA_FIELDS) {
      if (meta[field]) {
        findings.push({
          id: `meta_${field}`,
          type: "METADATA",
          label: `Metadata · ${field}`,
          severity: field === "Author" ? "HIGH" : "MEDIUM",
          value: String(meta[field]),
          context: `Document metadata "${field}" = "${meta[field]}"`,
          page: null,
          occurrences: 1,
        });
      }
    }
  } catch {
    // metadata read failure is non-fatal
  }
  onProgress(8);

  const pages: { pageNum: number; text: string }[] = [];
  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let text = "";
    let invisible = 0;
    for (const item of content.items) {
      if (!("str" in item) || !item.str) continue;
      const h = Math.abs(item.transform[3]) || Math.abs(item.transform[0]) || 0;
      if (h < 0.5 && item.str.trim().length > 2) invisible++;
      text += item.str + " ";
    }
    pages.push({ pageNum: p, text: text.replace(/\s+/g, " ").trim() });
    if (invisible > 3) {
      findings.push({
        id: `invis_p${p}`,
        type: "INVISIBLE_TEXT",
        label: "Invisible Text Layer",
        severity: "HIGH",
        value: `~${invisible} hidden chars`,
        context: `Page ${p}: ${invisible} invisible/near-invisible text items detected.`,
        page: p,
        occurrences: 1,
      });
    }
    onProgress(8 + Math.round((p / pageCount) * 55));
  }

  const fullText = pages.map((p) => p.text).join("\n");
  onProgress(66);

  const seen = new Set<string>();
  for (const [type, pattern] of Object.entries(PATTERNS)) {
    const re = new RegExp(pattern.regex.source, pattern.regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(fullText)) !== null) {
      const value = m[0].trim();
      const ctx = excerpt(fullText, m.index, m[0].length);
      if (!pattern.validate(value, ctx)) continue;
      const key = `${type}::${value.replace(/[\s-]/g, "").toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let pageNum: number | null = null;
      let cursor = 0;
      for (const p of pages) {
        cursor += p.text.length + 1;
        if (m.index < cursor) {
          pageNum = p.pageNum;
          break;
        }
      }
      findings.push({
        id: `${type}_${findings.length}`,
        type,
        label: pattern.label,
        severity: pattern.severity,
        value,
        context: ctx,
        page: pageNum,
        occurrences: 1,
      });
    }
  }
  onProgress(100);

  const order: Severity[] = ["CRITICAL", "HIGH", "MEDIUM"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { findings, metadata, pageCount };
}
