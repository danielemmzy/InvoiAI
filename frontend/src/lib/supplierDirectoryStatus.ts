/**
 * Supplier-directory status and selection rules.
 *
 * One definition per status, used by both summary cards and the row table, so the
 * counts and the rows cannot disagree:
 *   - blocked:  the workspace blocked the supplier or put a payment hold on it;
 *   - inactive: deactivated without a block (`is_active === false`);
 *   - active:   everything else. An inactive or blocked supplier is never active.
 *
 * Selection: an explicit `?vendor=` identity is resolved exactly. When it does not
 * match a supplier in the workspace the selection is *null* — opening a statement or
 * a documents drawer for a different supplier would be a financial record about the
 * wrong party.
 */

export type SupplierDirectoryStatus = "active" | "blocked" | "inactive";

export interface SupplierStatusRow {
  id: string;
  is_active?: boolean | null;
  is_blocked?: boolean | null;
  payment_hold?: boolean | null;
}

export function isSupplierHold(row: Pick<SupplierStatusRow, "is_blocked" | "payment_hold">): boolean {
  return Boolean(row.is_blocked || row.payment_hold);
}

export function supplierStatus(row: SupplierStatusRow): SupplierDirectoryStatus {
  if (isSupplierHold(row)) return "blocked";
  if (row.is_active === false) return "inactive";
  return "active";
}

export interface SupplierStatusCounts {
  active: number;
  blocked: number;
  inactive: number;
}

export function summarizeSupplierStatuses(rows: readonly SupplierStatusRow[]): SupplierStatusCounts {
  const counts: SupplierStatusCounts = { active: 0, blocked: 0, inactive: 0 };
  for (const row of rows) counts[supplierStatus(row)] += 1;
  return counts;
}

/**
 * @param rows          the supplier rows this workspace returned
 * @param vendorParam   the `?vendor=` value the screen was opened with, if any
 * @param blockedState  whether the screen is in its blocked-vendor state
 */
export function resolveDirectorySelection<T extends SupplierStatusRow>(
  rows: readonly T[],
  vendorParam: string | null | undefined,
  blockedState: boolean,
): T | null {
  if (vendorParam) return rows.find((row) => row.id === vendorParam) ?? null;
  if (blockedState) return rows.find(isSupplierHold) ?? null;
  return rows[0] ?? null;
}
