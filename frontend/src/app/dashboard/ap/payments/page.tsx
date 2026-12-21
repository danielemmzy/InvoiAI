"use client";

import PaymentsStitch from "@/components/stitch/payments/PaymentsStitch";

/**
 * Payments route rendered inside the shared canonical shell, which owns the application chrome.
 * Layouts transcribed from the approved Stitch frames:
 *  - Payment Instructions & Manual Status Handoff
 *  - SEPA XML Export & Batch Modal / SEPA Compiling / SEPA Sanctions Exception
 *  - Record Banking Status Handoff
 *  - Import Remittance CSV Modal
 *  - Generated Batches Management
 *  - Banking Exceptions & Blocked Beneficiaries
 */

export default function PaymentsPage() {
  return (
      <PaymentsStitch />
  );
}
