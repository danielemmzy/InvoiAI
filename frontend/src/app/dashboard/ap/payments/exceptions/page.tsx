"use client";

import PaymentExceptionsStitch from "@/components/stitch/payments/PaymentExceptionsStitch";

/**
 * Banking Exceptions & Blocked Beneficiaries — approved Stitch frame
 * `505a9bcd…`. Kept as its own route because the frame is a distinct screen
 * (export-halt banner, triage cards, diagnostic table), not a tab of the
 * payment instruction queue.
 *
 * The application shell is owned by `app/dashboard/layout.tsx`.
 */
export default function PaymentExceptionsPage() {
  return <PaymentExceptionsStitch />;
}
