import type { ReactNode } from 'react';

export interface DataTableProps {
  headers: string[];
  rows: Array<Array<ReactNode>>;
  caption?: string;
  emptyMessage?: string;
}

// Semantic data table behind every chart (R13) and the table-only
// reports. A column whose cells are all numbers right-aligns with
// tabular figures; strings stay left-aligned so mixed columns (money
// already formatted by the caller) read as text.
export function DataTable({
  headers,
  rows,
  caption,
  emptyMessage,
}: DataTableProps) {
  const isNumericColumn = (index: number) =>
    rows.length > 0 &&
    rows.some((row) => typeof row[index] === 'number') &&
    rows.every(
      (row) => row[index] === undefined || typeof row[index] === 'number',
    );

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm text-text-primary">
        {caption ? (
          <caption className="pb-2 text-left text-sm font-medium">
            {caption}
          </caption>
        ) : null}
        <thead>
          <tr className="border-b border-border-subtle">
            {headers.map((header, index) => (
              <th
                key={`${header}-${index}`}
                scope="col"
                className={`px-2 py-2 text-xs font-medium tracking-wide whitespace-nowrap text-text-secondary uppercase ${
                  isNumericColumn(index) ? 'text-right' : 'text-left'
                }`}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={headers.length}
                className="px-2 py-4 text-center text-text-secondary"
              >
                {emptyMessage ?? 'No data in this period.'}
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => (
              <tr
                key={rowIndex}
                className="border-b border-border-subtle"
              >
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={`px-2 py-2 whitespace-nowrap ${
                      typeof cell === 'number' || isNumericColumn(cellIndex)
                        ? 'text-right font-numeric'
                        : 'text-left'
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
