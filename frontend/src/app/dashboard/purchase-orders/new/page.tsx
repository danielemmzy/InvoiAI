"use client";

import { PurchaseOrderCreatePage } from "@/components/supplier-procurement/PurchaseOrderCreatePage";

/**
 * PR-07 — Create or edit purchase order.
 *
 * No `<Suspense>` wrapper: `PurchaseOrderCreatePage` reads no dynamic request
 * data (`useSearchParams`, `usePathname`, cookies), so the boundary only
 * produced a server-rendered loading fallback that the client never rendered —
 * the whole cause of the React #418 hydration mismatch on this board. The
 * board's own loading, error and disabled states are unchanged.
 */
export default function NewPurchaseOrderRoute() {
  return <PurchaseOrderCreatePage />;
}
