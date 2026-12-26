import type { ReactNode } from "react";

export type Column<Row> = {
  /** Stable key, also used as the header cell key. */
  key: string;
  /** Visible column label — upper-cased by CSS, so pass the board's words. */
  label: string;
  /** Horizontal alignment; numbers are right-aligned. */
  align?: "start" | "end";
  /** Render the cell. Return a node, a string or `null` for an empty cell. */
  render: (row: Row, index: number) => ReactNode;
  /** Optional className applied to the body cell. */
  cellClassName?: string;
  /** Header label is a sort control when provided. */
  sortable?: boolean;
};

/**
 * Canonical data table — board AP-01: `#e8edf6` header band with an 11px
 * letter-spaced caption row, 52px rows, 1px `--v3-border` separators.
 *
 * The table renders only what it is given: an empty `rows` collection shows the
 * caller's empty state, never a fabricated placeholder row.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  labelledBy,
  emptyState,
}: {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row, index: number) => string;
  /** Accessible table caption; visually hidden. */
  caption?: string;
  labelledBy?: string;
  emptyState?: ReactNode;
}) {
  if (rows.length === 0 && emptyState) return <>{emptyState}</>;
  return (
    <div className="v3-table-wrap">
      <table className="v3-table" aria-labelledby={labelledBy} aria-describedby={caption ? undefined : undefined}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.align === "end" ? "v3-table-cell-end" : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={[
                    column.align === "end" ? "v3-table-cell-end" : "",
                    column.cellClassName ?? "",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined}
                >
                  {column.render(row, index)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default DataTable;
