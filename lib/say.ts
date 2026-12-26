// Errors in words a visitor can act on.

/** An error already written for the visitor. */
export class Say extends Error {}

/** A part of pulp did not arrive: the file is not to blame. Safari has its own words for it, pdf.js too. */
export const notLoaded = (e: unknown) => /failed to (load|fetch)|load failed|importing a module script failed|network|dynamically imported|fake worker/i.test((e as Error)?.message ?? String(e));

/** Say what went wrong and what to do, in words a visitor can act on. */
export function explain(e: unknown): string {
  if (e instanceof Say) return e.message;
  const m = (e as Error)?.message ?? String(e);
  if ((e as Error)?.name === "NotReadableError") return "This browser can’t read the file. It was moved or changed, or it is too big for this device. Open it again.";
  if (/encrypted|password/i.test(m)) return "This PDF is locked. Remove its password first, then try again.";
  if (/WinAnsi|cannot encode/i.test(m)) return "Some letters here are not in pulp’s built-in font, which covers Western European text. Remove them (for example ₹, emoji or Hindi) and try again.";
  if (/memory|allocation|array length|too large/i.test(m)) return "The file is too big for this browser tab. Close other tabs, or split the PDF and do it in parts.";
  if (notLoaded(e)) return "A part of pulp could not be loaded. Check your connection and try again.";
  if (/could not be decoded|decode/i.test(m)) return "This browser can’t open that picture. Save it as JPG or PNG and add it again.";
  if (/no PDF header|failed to parse|invalid (pdf|object)|expected instance|trailer|xref/i.test(m)) return "This PDF is damaged. Run “Fix a broken PDF” on it first.";
  return `That did not work: ${m}. Try again, or run “Fix a broken PDF” on the file first.`;
}
