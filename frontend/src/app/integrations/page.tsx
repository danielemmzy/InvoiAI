"use client";

import IntegrationsStitch from "@/components/stitch/integrations/IntegrationsStitch";

/**
 * Integrations & ERP Sync Hub rendered inside the shared canonical shell, which owns the application chrome.
 * Layouts transcribed from the approved Stitch frames:
 *  - Accounting Integrations & ERP Sync Hub
 *  - Connect Provider Modal
 *  - Sync Error & Bill Recovery
 *  - Sync In Progress & Live Logs
 */

export default function IntegrationsPage() {
  return (
      <IntegrationsStitch />
  );
}
