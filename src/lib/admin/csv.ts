/*
 * CSV as spreadsheets read and write it (RFC 4180): commas, double quotes around fields that need
 * them, CRLF line ends, and a byte-order mark so Excel reads Arabic and Hebrew correctly.
 *
 * A cell starting with = + - @ (or a tab or carriage return) would run as a formula when the file is
 * opened in a spreadsheet; such text cells are written with a leading apostrophe, which spreadsheets
 * show as plain text, and the apostrophe is removed again on import.
 */

const FORMULA = /^[=+\-@\t\r]/;
const NUMBER = /^-?\d+(\.\d+)?$/;

function cell(value: string): string {
  const safe = FORMULA.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: string[][]): string {
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvRefused";
  }
}

/** Rows of cells. Quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endField = () => {
    row.push(/^'[=+\-@\t\r]/.test(field) ? field.slice(1) : field);
    field = "";
  };
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === ",") endField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      endField();
      rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted)
    throw new CsvError(
      "The file ends inside a quoted cell: a quote mark is missing.",
    );
  if (field !== "" || row.length > 0) {
    endField();
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}
