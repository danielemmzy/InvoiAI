/**
 * Payment queue sorting.
 *
 * The queue contract returns approved vouchers in server order. Sorting is a
 * browser-side view over the rows already returned — it never re-pages or
 * re-queries on the server, and it never combines amounts across currencies.
 */

export type PaymentSortKey = "supplier" | "voucher" | "amount" | "due_date";
export type PaymentSortDirection = "asc" | "desc";

type SortableRow = {
  document_id: string;
  document_number?: string | null;
  vendor_name?: string | null;
  amount?: number | null;
  due_date?: string | null;
};

function compareText(a: string | null | undefined, b: string | null | undefined) {
  return (a ?? "").toLocaleLowerCase("en-GB").localeCompare((b ?? "").toLocaleLowerCase("en-GB"));
}

function compareNumber(a: number | null | undefined, b: number | null | undefined) {
  return (a ?? 0) - (b ?? 0);
}

function compareDate(a: string | null | undefined, b: string | null | undefined) {
  return (a ?? "").localeCompare(b ?? "");
}

/** Rows without a value always sink to the bottom, whichever direction is chosen. */
export function sortPaymentRows<T extends SortableRow>(
  rows: readonly T[],
  key: PaymentSortKey | null,
  direction: PaymentSortDirection,
): T[] {
  if (!key) return [...rows];
  const sign = direction === "asc" ? 1 : -1;
  const compare = (a: T, b: T) => {
    if (key === "amount") return compareNumber(a.amount, b.amount) * sign;
    if (key === "due_date") return compareDate(a.due_date, b.due_date) * sign;
    if (key === "voucher") return compareText(a.document_number, b.document_number) * sign;
    return compareText(a.vendor_name, b.vendor_name) * sign;
  };
  const hasValue = (row: T) => {
    if (key === "amount") return row.amount != null;
    if (key === "due_date") return !!row.due_date;
    if (key === "voucher") return !!row.document_number;
    return !!row.vendor_name;
  };
  return [...rows].sort((a, b) => {
    const aEmpty = !hasValue(a);
    const bEmpty = !hasValue(b);
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    return compare(a, b);
  });
}

/** A new column starts ascending; the active column flips. */
export function nextSortDirection(
  currentKey: PaymentSortKey | null,
  currentDirection: PaymentSortDirection,
  key: PaymentSortKey,
): PaymentSortDirection {
  if (currentKey !== key) return "asc";
  return currentDirection === "asc" ? "desc" : "asc";
}
