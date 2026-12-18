// Pasting a CSV, or cells copied from a spreadsheet, as a Markdown table. Pure functions over text;
// the paste handler is in csvPaste.ts.

/**
 * The rows of `text` if it looks like a table: tab-separated (what Numbers, Excel and Google
 * Sheets copy), else comma- or semicolon-separated. At least two rows of at least two columns,
 * every row the same width. Quoted fields may hold the separator, "" for a quote, and new lines.
 * Null for anything else, so ordinary text pastes as it is.
 */
export function parseTable(text: string): string[][] | null {
  const body = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!body.includes("\n")) return null;
  // Already Markdown: leave it.
  if (/^\s*\|/.test(body)) return null;
  for (const sep of ["\t", ",", ";"]) {
    if (!body.includes(sep)) continue;
    const rows = split(body, sep);
    if (rows && rows.length >= 2 && rows[0].length >= 2 && rows.every((r) => r.length === rows[0].length)) return rows;
  }
  return null;
}

/** Splits delimited text into rows of fields, honouring quotes. Null if a quote is left open. */
function split(text: string, sep: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) return null;
  row.push(field);
  rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

const NUMBER = /^[-+]?[£$€]?\d[\d,]*(\.\d+)?%?$/;

/**
 * Rows as a Markdown table: the first row is the header, the columns padded to line up in the
 * source, and a column of numbers right-aligned. Pipes are escaped; new lines in a cell become <br>.
 */
export function toMarkdownTable(rows: string[][]): string {
  const cells = rows.map((r) => r.map((f) => f.replace(/\|/g, "\\|").replace(/\n/g, "<br>")));
  const columns = cells[0].length;
  const numeric = Array.from({ length: columns }, (_, c) => {
    const values = cells.slice(1).map((r) => r[c]).filter((v) => v !== "");
    return values.length > 0 && values.every((v) => NUMBER.test(v));
  });
  const widths = Array.from({ length: columns }, (_, c) => Math.max(3, ...cells.map((r) => [...r[c]].length)));
  const pad = (v: string, c: number) => (numeric[c] ? v.padStart(widths[c]) : v.padEnd(widths[c]));
  const line = (r: string[]) => `| ${r.map(pad).join(" | ")} |`;
  const rule = `| ${widths.map((w, c) => (numeric[c] ? `${"-".repeat(w - 1)}:` : "-".repeat(w))).join(" | ")} |`;
  return [line(cells[0]), rule, ...cells.slice(1).map(line)].join("\n");
}

/**
 * The table to insert at `pos` in `doc`, with blank lines around it so it stands as its own
 * block: a table can't start mid-paragraph.
 */
export function tableAt(doc: string, pos: number, table: string): string {
  const before = doc.slice(0, pos);
  const after = doc.slice(pos);
  const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail = after === "" ? "\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  return `${lead}${table}${trail}`;
}
