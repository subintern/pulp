// The letters of pulp's built-in font: Windows-1252, which covers Western European text.

import { Say } from "@/lib/say";

/** For use between [ and ] of a regular expression. */
export const LETTERS = "\\x20-\\x7e\\xa0-\\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const OTHER = new RegExp(`[^${LETTERS}]`, "u");

/** The line as the built-in font can write it, with Rs for ₹. `where` names the line when a letter is missing. */
export function writable(line: string, where: string): string {
  const text = line
    .normalize("NFC")
    .replace(/₹\s?/g, "Rs ")
    .replace(/[\t\u2000-\u200a\u202f]/g, " ")
    .replace(/[\u2010\u2011\u2212]/g, "-")
    .replace(/[\0-\x1f\x7f-\x9f\xad\u200b\u200e\u200f\u2060\ufeff]/g, ""); // eslint-disable-line no-control-regex
  const letter = OTHER.exec(text)?.[0];
  if (letter) throw new Say(`${where} has “${letter}”. pulp’s built-in font covers Western European letters only, so it can’t print that. Take it out and try again.`);
  return text;
}

/** Cut a word that is wider than a line into parts that fit. */
export function parts(word: string, max: number, width: (text: string) => number): string[] {
  if (width(word) <= max) return [word];
  const out: string[] = [];
  let part = "";
  let w = 0;
  for (const c of word) {
    const cw = width(c);
    if (part && w + cw > max) {
      out.push(part);
      part = "";
      w = 0;
    }
    part += c;
    w += cw;
  }
  out.push(part);
  return out;
}
