"use client";

import { Suspense, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Query-scoped shell destinations (e.g. `/dashboard/purchase-orders?view=receipts`
 * → `Goods receipts`) need the query string, but the dashboard routes are
 * statically prerendered, so the query may only be read on the client.
 *
 * `useSearchParams()` is therefore read inside a Suspense boundary whose
 * fallback is the same markup rendered without a query — first paint resolves
 * the destination to its plain parent, then the query resolves it exactly.
 */
function QueryReader({ render }: { render: (search: string) => ReactNode }) {
  const search = useSearchParams()?.toString() ?? "";
  return <>{render(search)}</>;
}

export function WithShellSearch({
  render,
  fallback,
}: {
  render: (search: string) => ReactNode;
  fallback: ReactNode;
}) {
  return (
    <Suspense fallback={fallback}>
      <QueryReader render={render} />
    </Suspense>
  );
}

export default WithShellSearch;
