// The words of a page as rows and columns. An amount under the wrong heading is worse
// than an extra column, so whatever is not clear stays apart.

import { apart, lineText, type Word } from "@/lib/text";

interface Cell {
  row: number;
  x0: number;
  x1: number;
  words: Word[];
  text: string;
  /** an amount or another bare number */
  figure: boolean;
  /** cells of other rows with the same left or right edge */
  peers: number;
  /** nothing else stands in its row */
  alone: boolean;
}

export interface Column {
  x0: number;
  x1: number;
  figure: boolean;
  /** where the words of its heading start; empty without one */
  heads: number[];
  /** where its words start, and where its figures end */
  starts: number[];
  ends: number[];
}

/** An amount as a number for the sheet, everything else as the text it is. */
export type Value = string | { v: number; indian: boolean; currency: string };

const MONEY = /^(?:(?:[$€£₹]|rs\.?|inr|usd|eur|gbp)\s*)?[(+\-−]?\d[\d.,'’]*[.,]\d{2}[)\-−]?$/iu;
const FIGURE = /^(?:[^\p{L}\d]|rs\.?|inr|usd|eur|gbp)*\d[\d.,'’ ]*[)\-−]?\s*(?:cr|dr)?\.?$/iu;
const SAME = 1.5; // points between two edges that line up

const overlap = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

function cell(row: number, words: Word[]): Cell {
  const text = lineText(words);
  return { row, x0: words[0].x0, x1: Math.max(...words.map((w) => w.x1)), words, text, figure: FIGURE.test(text), peers: 0, alone: false };
}

/** Lines cut where the gap is wider than a space between words. */
function cellsOf(lines: Word[][]): Cell[] {
  const gaps = lines.flatMap((l) => l.slice(1).map((w, i) => (w.x0 - l[i].x1) / w.h)).filter((g) => g > 0.1 && g < 1).sort((a, b) => a - b);
  const wide = Math.min(0.96, Math.max(0.42, (gaps[Math.floor(gaps.length / 5)] ?? 0.28) * 1.6));
  return lines.flatMap((line, row) => {
    // a justified line has wide spaces everywhere, and so have headings right above their amounts
    const heads = lines.slice(row + 1, row + 3).some((l) => MONEY.test(l.at(-1)!.text) || l.filter((w) => MONEY.test(w.text)).length > 1);
    const own = line.slice(1).map((w, i) => (w.x0 - line[i].x1) / w.h).filter((g) => g > 0.1);
    const even = own.length >= 3 && !heads ? Math.min(1.3, Math.min(...own) * 1.5) : 0;
    const cells: Cell[] = [];
    let from = 0;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length) {
        const [a, b] = [line[i - 1], line[i]];
        const money = [a, b].filter((w) => MONEY.test(w.text)).length;
        const gap = (b.x0 - a.x1) / b.h;
        if (!apart(a, b) || (money < 2 && gap <= (money ? wide : Math.max(wide, even)))) continue;
      }
      cells.push(cell(row, line.slice(from, i)));
      from = i;
    }
    if (cells.length === 1) cells[0].alone = true;
    return cells;
  });
}

/** Rows that may head a table: a few words side by side without a digit, with amounts below them. Headings of two lines are one. */
function headingsOf(cells: Cell[], lines: Word[][]): number[][] {
  const out: number[][] = [];
  let open: number[] = []; // seen, no amounts below yet
  for (const row of lines.keys()) {
    const mine = cells.filter((c) => c.row === row);
    const gap = open.length ? lines[row][0].y - lines[open.at(-1)!][0].y : 0;
    if (mine.length >= (out.length ? 3 : 2) && !mine.some((c) => /\d/.test(c.text))) open = gap > lines[row][0].h * 2.5 ? [row] : [...open, row];
    else if (open.length && mine.some((c) => MONEY.test(c.words[0].text))) {
      out.push(open);
      open = [];
    }
  }
  return out;
}

/** The columns, found from what is surest to what is not: headings, amounts, words. */
function columnsOf(cells: Cell[], heading: number[], before: Column[]): Column[] {
  const figures = cells.filter((c) => c.figure);
  // a page that goes on with the table of the last one, without its headings
  const goesOn =
    !heading.length &&
    figures.length > 0 &&
    figures.filter((c) => before.filter((o) => overlap(o, c) > 0.5).length === 1).length >= figures.length * 0.8 &&
    figures.some((c) => before.some((o) => o.ends.some((x) => Math.abs(x - c.x1) < SAME)));
  const columns = goesOn ? before.map((c) => ({ ...c })) : [];

  // two headings with a small gap can look like one, so a heading of many words comes after the amounts
  const rank = (c: Cell) => (heading.includes(c.row) ? (c.words.length > 1 ? 2 : 0) : c.figure ? 1 : c.alone ? 4 : 3);
  const order = cells.toSorted((a, b) => rank(a) - rank(b) || (a.figure && b.figure ? b.peers - a.peers : 0) || a.x1 - a.x0 - (b.x1 - b.x0));
  for (const c of order) {
    const hits = columns.filter((o) => overlap(o, c) > 0.5);
    const kind = rank(c);
    if (hits.length > 1 || (kind === 4 && columns.length)) continue; // runs across: a title, or a long description
    let own = hits[0];
    if (!own) columns.push((own = { x0: c.x0, x1: c.x1, figure: false, heads: [], starts: [], ends: [] }));
    // a number that lines up with nothing says little about how wide the column is
    if (kind !== 1 || c.peers || Math.abs(own.x0 - c.x0) < SAME || Math.abs(own.x1 - c.x1) < SAME) {
      own.x0 = Math.min(own.x0, c.x0);
      own.x1 = Math.max(own.x1, c.x1);
    }
    if (c.figure) own.ends.push(c.x1);
    else if (kind === 3) own.starts.push(c.x0);
    own.figure ||= c.figure;
    if (heading.includes(c.row)) own.heads.push(c.x0);
  }
  return columns.sort((a, b) => a.x0 - b.x0);
}

/** The column a piece of a row belongs to. */
function homeOf(c: { x0: number; x1: number }, columns: Column[], figure: boolean): number {
  const hits = columns.flatMap((o, i) => (overlap(o, c) > 0.5 ? [i] : []));
  if (hits.length && !figure) return hits[0];
  const at = hits.length ? hits : columns.map((_, i) => i);
  return at.reduce((a, b) => (overlap(columns[b], c) > overlap(columns[a], c) ? b : a), at[0]);
}

/** Cut a cell that holds two columns with no more than a space between them. */
function split(c: Cell, columns: Column[], heading: boolean): Cell[] {
  if (columns.filter((o) => overlap(o, c) > 0.5).length < 2) return [c];
  for (let i = c.words.length - 1; i > 0; i--) {
    const [left, right] = [cell(c.row, c.words.slice(0, i)), cell(c.row, c.words.slice(i))];
    const [a, b] = [homeOf(c.words[i - 1], columns, true), homeOf(right, columns, right.figure)];
    if (!apart(c.words[i - 1], c.words[i])) continue;
    // where a word starts inside a long piece is only known roughly
    const near = Math.max(SAME, c.words[i].h * 0.35);
    const money = MONEY.test(right.words[0].text);
    const fits = right.figure
      ? ((money || !c.alone) && columns[b].ends.some((x) => Math.abs(x - right.x1) < SAME)) || (money && columns[b].heads.length > 0 && b !== homeOf(left, columns, false))
      : a !== b && (heading || (!c.alone && [...columns[b].starts, ...(i === 1 ? columns[b].heads : [])].some((x) => Math.abs(x - right.x0) < near)));
    if (fits) return [...split({ ...left, alone: c.alone }, columns, heading), right];
  }
  return [c];
}

/** Headings and what stands under them do not always overlap: join a column without a heading to the one it belongs to. */
function joined(columns: Column[], cells: Cell[]): Column[] {
  if (!columns.some((c) => c.heads.length)) return columns;
  const out = columns.map((column, i) => ({ column, cells: cells.filter((c) => homeOf(c, columns, c.figure) === i) }));
  const shared = (a: Cell[], b: Cell[]) => a.some((c) => b.some((d) => d.row === c.row));
  for (let i = 0; i < out.length; i++) {
    const { column, cells: mine } = out[i];
    if (column.heads.length) continue;
    const [left, right] = [out.at(i ? i - 1 : out.length), out.at(i + 1)];
    const spanned = (o: Column) => cells.some((c) => overlap(c, o) > 0.5 && overlap(c, column) > 0.5);
    let to: (typeof out)[number] | undefined;
    if (right?.column.heads.length && !right.column.figure && !shared(mine, right.cells) && (column.figure ? !left || shared(mine, left.cells) : spanned(right.column))) to = right;
    else if (left && !left.column.figure && !shared(mine, left.cells)) to = left;
    else if (left && !left.column.figure && !column.figure) {
      // words that start somewhere else in every row are the rest of the description
      const lined = Math.max(...mine.map((c) => mine.filter((d) => Math.abs(d.x0 - c.x0) < SAME).length));
      if (lined === 1 || lined * 2 < mine.length) to = left;
    }
    if (!to) continue;
    const o = to.column;
    to.column = { x0: Math.min(o.x0, column.x0), x1: Math.max(o.x1, column.x1), figure: o.figure || column.figure, heads: o.heads, starts: [...o.starts, ...column.starts], ends: [...o.ends, ...column.ends] };
    to.cells = [...to.cells, ...mine];
    out.splice(i--, 1);
  }
  return out.map((o) => o.column);
}

/** 1,02,345.00 and (1,234.50) as numbers, or null when there is more than one way to read it. */
function amount(text: string): { v: number; comma: boolean; indian: boolean; currency: string } | null {
  const currency = /^(?:[$€£₹]|rs\.?|inr|usd|eur|gbp)\s*/iu.exec(text)?.[0] ?? "";
  const m = /^(?:\((\d[\d.,]*)\)|([+\-−]?)(\d[\d.,]*)([-−]?))$/.exec(text.slice(currency.length));
  if (!m || (m[2] && m[4])) return null;
  const digits = m[1] ?? m[3];
  const indian = /^[1-9]\d?(?:,\d{2})+,\d{3}\.\d{2}$/.test(digits);
  const comma = /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+),\d{2}$/.test(digits);
  if (!indian && !comma && !/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\.\d{2}$/.test(digits)) return null;
  if (digits.replace(/\D/g, "").length > 15) return null; // more than a sheet can hold exactly
  const v = Number(comma ? digits.replaceAll(".", "").replace(",", ".") : digits.replaceAll(",", ""));
  return { v: v && (m[1] || m[4] || (m[2] && m[2] !== "+")) ? -v : v, comma, indian, currency };
}

type Row = (Value | undefined)[];
interface Table {
  rows: Row[];
  columns: Column[];
}

function layout(cells: Cell[], heading: number[], before: Column[]): { cells: Cell[]; columns: Column[] } {
  for (const c of cells) c.peers = cells.filter((o) => o.row !== c.row && (Math.abs(o.x0 - c.x0) < SAME || Math.abs(o.x1 - c.x1) < SAME)).length;
  const columns = columnsOf(cells, heading, before);
  const parts = cells.flatMap((c) => split(c, columns, heading.includes(c.row)));
  for (const c of parts) if (heading.includes(c.row)) columns[homeOf(c, columns, false)].heads.push(c.x0);
  return { cells: parts, columns: joined(columns, parts) };
}

/** Rows and columns of one page. `before`: the columns the page before it ended with. */
export function tableOf(lines: Word[][], before: Column[]): Table {
  const all = cellsOf(lines);
  const indian = all.some((c) => amount(c.text)?.indian);
  const between = (from: number, to = lines.length) => all.filter((c) => c.row >= from && c.row < to);

  // every table has its own columns, from its headings down to the next ones
  const tables: number[][] = [[]];
  const headings = headingsOf(all, lines);
  for (const [i, heading] of headings.entries()) {
    const { cells, columns } = layout(between(heading[0], headings[i + 1]?.[0]), heading, []);
    const money = cells.filter((c) => MONEY.test(c.words[0].text));
    // headings have the amounts under them; other words side by side do not
    if (money.filter((c) => columns[homeOf(c, columns, true)].heads.length).length >= money.length * 0.8) tables.push(heading);
  }

  const rows: Row[] = lines.map(() => []);
  let columns = before;
  for (const [i, heading] of tables.entries()) {
    const part = between(heading[0] ?? 0, tables[i + 1]?.[0]);
    if (!part.length) continue;
    const table = layout(part, heading, columns);
    columns = table.columns;
    const held = columns.map(() => new Map<number, string>());
    for (const c of table.cells) {
      const column = held[homeOf(c, columns, c.figure)];
      column.set(c.row, column.has(c.row) ? `${column.get(c.row)} ${c.text}` : c.text);
    }
    for (const [at, column] of held.entries()) {
      for (const [row, text] of column) rows[row][at] = text;
      // numbers only when every amount of the column is written the same clear way
      const money = [...column].filter(([, text]) => FIGURE.test(text) && !/^\d+$/.test(text)).map(([row, text]) => ({ row, text, is: amount(text) }));
      if (money.some((m) => !m.is || m.is.comma !== money[0].is!.comma || m.is.currency.trim() !== money[0].is!.currency.trim())) continue;
      if (money.every((m) => /^\d\d[.,](?:0[1-9]|1[0-2])$/.test(m.text))) continue; // days and months
      for (const m of money) rows[m.row][at] = { v: m.is!.v, indian, currency: m.is!.currency };
    }
  }
  return { rows, columns };
}

/** Share number formats and column widths between the browser and the CLI. */
export function sheetData(table: Table) {
  const wide = table.columns.map(() => 8);
  const rows = table.rows.map((row) => {
    const title = Object.keys(row).length < 2;
    return row.map((cell, i) => {
      if (typeof cell !== "object") {
        if (!title) wide[i] = Math.max(wide[i], Math.min(40, (cell ?? "").length + 2));
        return cell;
      }
      const { v, indian, currency } = cell;
      wide[i] = Math.max(wide[i], v.toFixed(2).length * 1.3 + currency.length + 2);
      const format = !indian || Math.abs(v) < 1e5 ? "#,##0.00" : Math.abs(v) < 1e7 ? "##\\,##\\,##0.00" : "##\\,##\\,##\\,##0.00";
      return { t: "n" as const, v, z: currency ? `"${currency}"${format}` : format };
    });
  });
  return { rows: rows.length ? rows : [[""]], widths: wide.map((wch) => ({ wch })) };
}
