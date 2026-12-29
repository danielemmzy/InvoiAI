"use client";

import { SupplierCreatePage } from "@/components/supplier-procurement/SupplierMasterPages";

/**
 * PR-02 — Create supplier.
 *
 * No `<Suspense>` wrapper: `SupplierCreatePage` reads no dynamic request data
 * (`useSearchParams`, `usePathname`, cookies), so the boundary only produced a
 * server-rendered loading fallback that the client never rendered — the whole
 * cause of the React #418 hydration mismatch on this board. The board's own
 * loading, error and disabled states are unchanged.
 */
export default function NewVendorPage() {
  return <SupplierCreatePage />;
}
