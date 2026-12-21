"use client";

import InsightsStitch from "@/components/stitch/reports/InsightsStitch";

/**
 * AP Insights route rendered inside the shared canonical shell, which owns the application chrome.
 * Layouts transcribed from the approved Stitch frames:
 *  - AP Insights - Loading & Generating Insights
 *  - AP Insights - Empty & Dismissed State
 *  - AP Insights - Load Failure & Retry State
 *  - Mobile AP Insights
 */

export default function InsightsPage() {
  return (
      <InsightsStitch />
  );
}
