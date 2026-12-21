"use client";

import AgingStitch from "@/components/stitch/reports/AgingStitch";

/**
 * AP Reports & Aging route rendered inside the shared canonical shell, which owns the application chrome.
 * Layouts transcribed from the approved Stitch frames:
 *  - AP Reports & Aging Insights
 *  - AP Reports – Empty Filtered Zero-State & Recovery
 *  - AP Reports – Export Aging Report & Audit Snapshot
 *  - AP Reports – Delinquency Risk & Overdue Stratification Deep-Dive
 *  - Mobile AP Aging – Outstanding Balance
 */

export default function AgingPage() {
  return (
      <AgingStitch />
  );
}
