// Pure CSV rendering (07-workflows/07-reporting §4): RFC 4180 quoting,
// UTF-8 BOM prefix for Excel, CRLF line endings. Money stays integer
// minor until a caller formats it — cells here are strings/numbers/null
// only, so a money cell is the minor integer and the currency rides in
// its own column (callers follow that rule; see exports.ts).

export type CsvCell = string | number | null;

// RFC 4180: quote when the cell contains a comma, quote, CR or LF;
// double any embedded quotes. Numbers render plain (no grouping).
export function escapeCsvCell(value: CsvCell): string {
  if (value === null) {
    return '';
  }
  const text = String(value);
  return /[",\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

// One header row + data rows, BOM-prefixed, every line CRLF-terminated
// (including the last, per RFC 4180's line-break rule).
export function toCsv(
  headers: string[],
  rows: Array<Array<CsvCell>>,
): string {
  const lines = [
    headers,
    ...rows,
  ].map((cells) => cells.map((cell) => escapeCsvCell(cell)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const UNSAFE_FILENAME_CHARS = /[^a-zA-Z0-9-]/g;

// `bookwise-<report>-<from>-to-<to>.csv` (dates are plain YYYY-MM-DD
// from the validated range; anything else is stripped, never thrown).
export function csvFilename(
  report: string,
  range: { fromISO: string; toISO: string },
): string {
  const safeReport = report.replace(UNSAFE_FILENAME_CHARS, '-');
  const safeFrom = range.fromISO.replace(UNSAFE_FILENAME_CHARS, '-');
  const safeTo = range.toISO.replace(UNSAFE_FILENAME_CHARS, '-');
  return `bookwise-${safeReport}-${safeFrom}-to-${safeTo}.csv`;
}
