"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import APOverviewStitch from "@/components/stitch/ap/APOverviewStitch";
import ApInvoiceRegister from "@/components/stitch/ap/ApInvoiceRegister";

/**
 * Accounts Payable control center — the existing `/dashboard/ap` route.
 *
 * Product Owner direction: one route, two approved views, URL-backed.
 *   `?view=overview` → AP Overview (Consistent Customer Desktop p5)
 *   anything else     → Invoices (p7), which is what the Invoices navigation
 *                       destination has always opened, so every existing bare
 *                       link and deep link keeps working.
 * Aging, Exceptions and Payments stay on their own routes.
 */
function APRoute() {
  const params = useSearchParams();
  const view = params.get("view") === "overview" ? "overview" : "invoices";
  return view === "overview" ? <APOverviewStitch /> : <ApInvoiceRegister />;
}

export default function APPage() {
  return (
    <Suspense
      fallback={
        <div className="sk-canvas sk-canvas--wq">
          <div className="sk-skeleton" style={{ height: 240 }} />
        </div>
      }
    >
      <APRoute />
    </Suspense>
  );
}
