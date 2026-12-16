import { Fragment } from 'react';

export interface HeatmapCell {
  value: number;
  label: string;
}

export interface HeatmapRow {
  label: string;
  cells: HeatmapCell[];
}

export interface HeatmapTableProps {
  rows: HeatmapRow[];
  columnLabels?: string[];
  caption?: string;
}

// Occupancy heatmap (§3.3, the one justified heatmap): every cell shows
// its text value, so colour intensity is decoration, never the encoding.
// The same data renders as a semantic table directly below the grid.
export function HeatmapTable({
  rows,
  columnLabels,
  caption,
}: HeatmapTableProps) {
  const columnCount = rows[0]?.cells.length ?? 0;
  const max = rows.reduce(
    (highest, row) =>
      row.cells.reduce(
        (rowHighest, cell) => Math.max(rowHighest, cell.value),
        highest,
      ),
    0,
  );

  if (rows.length === 0 || columnCount === 0) {
    return (
      <p className="text-sm text-text-secondary">No data in this period.</p>
    );
  }

  const cellClass = (value: number) =>
    value <= 0
      ? 'bg-bg-subtle text-text-secondary'
      : max > 0 && value < max / 3
        ? 'bg-accent-subtle text-text-primary'
        : max > 0 && value < (2 * max) / 3
          ? 'bg-bg-selected text-text-primary'
          : 'bg-accent-solid text-text-on-accent';

  const headers =
    columnLabels && columnLabels.length === columnCount
      ? columnLabels
      : Array.from({ length: columnCount }, (_, index) => `Cell ${index + 1}`);

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto">
        <div
          role="img"
          aria-label="Occupancy heatmap. The same values are in the table below."
          className="grid min-w-max gap-1"
          style={{
            gridTemplateColumns: `minmax(7rem, auto) repeat(${columnCount}, minmax(3.5rem, 1fr))`,
          }}
        >
          <span aria-hidden="true" />
          {headers.map((header) => (
            <span
              key={header}
              aria-hidden="true"
              className="text-center text-xs whitespace-nowrap text-text-secondary"
            >
              {header}
            </span>
          ))}
          {rows.map((row, rowIndex) => (
            <Fragment key={`${row.label}-${rowIndex}`}>
              <span
                title={row.label}
                className="truncate py-1 pr-2 text-sm font-medium text-text-primary"
              >
                {row.label}
              </span>
              {row.cells.map((cell, index) => (
                <span
                  key={`${row.label}-${headers[index] ?? index}`}
                  title={`${row.label} · ${headers[index] ?? ''}: ${cell.label}`}
                  aria-hidden="true"
                  className={`rounded-sm px-1 py-1 text-center font-numeric text-xs whitespace-nowrap ${cellClass(cell.value)}`}
                >
                  {cell.label}
                </span>
              ))}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm text-text-primary">
          <caption className="sr-only">
            {caption ?? 'Heatmap data table'}
          </caption>
          <thead>
            <tr className="border-b border-border-subtle">
              <th
                scope="col"
                className="px-2 py-2 text-left text-xs font-medium tracking-wide text-text-secondary uppercase"
              >
                Row
              </th>
              {headers.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="px-2 py-2 text-right text-xs font-medium tracking-wide whitespace-nowrap text-text-secondary uppercase"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr
                key={`${row.label}-${rowIndex}`}
                className="border-b border-border-subtle"
              >
                <th
                  scope="row"
                  className="px-2 py-2 text-left font-medium whitespace-nowrap"
                >
                  {row.label}
                </th>
                {row.cells.map((cell, index) => (
                  <td
                    key={`${row.label}-${headers[index] ?? index}`}
                    className="px-2 py-2 text-right font-numeric whitespace-nowrap"
                  >
                    {cell.label}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
