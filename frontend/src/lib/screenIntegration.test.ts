import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

/**
 * Source-to-screen integration guard.
 *
 * A helper module with passing unit tests says nothing about whether any screen
 * uses it. Each case below reads the real screen source and asserts that the
 * helper is imported *and* invoked there, so "the screen was not changed" cannot
 * pass as "the family is implemented".
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "..");

function source(relative: string): string {
  return readFileSync(resolve(src, relative), "utf8");
}

interface Wiring {
  screen: string;
  helper: string;
  /** An exported symbol from the helper that the screen must actually call. */
  symbol: string;
}

const WIRING: Wiring[] = [
  { screen: "app/dashboard/page.tsx", helper: "@/lib/v3Overview", symbol: "buildOverviewCards" },
  { screen: "app/dashboard/page.tsx", helper: "@/lib/reportsView", symbol: "resolveReportRange" },
  { screen: "components/stitch/payments/PaymentsStitch.tsx", helper: "@/lib/paymentSubmit", symbol: "createPaymentSubmitController" },
  { screen: "components/stitch/settings/SettingsOrgStitch.tsx", helper: "@/lib/settingsForm", symbol: "confirmOrganizationSave" },
  { screen: "components/stitch/team/TeamAccessStitch.tsx", helper: "@/lib/teamAccess", symbol: "invitationCreatedMessage" },
  { screen: "components/stitch/ReconciliationSummaryCard.tsx", helper: "@/lib/reconciliationOverview", symbol: "buildReconciliationOverview" },
  { screen: "components/stitch/integrations/IntegrationsStitch.tsx", helper: "@/lib/integrationsView", symbol: "readConnections" },
  { screen: "components/stitch/reports/InsightsStitch.tsx", helper: "@/lib/reportsView", symbol: "trendBoundary" },
];

for (const { screen, helper, symbol } of WIRING) {
  test(`${screen} imports and calls ${symbol} from ${helper}`, () => {
    const text = source(screen);
    assert.match(text, new RegExp(`from\\s+["']${helper.replace(/[/@]/g, (c) => `\\${c}`)}["']`), `${screen} must import ${helper}`);
    const calls = text.split(`${symbol}(`).length - 1;
    assert.ok(calls >= 1, `${screen} must call ${symbol}() — an import alone is not an implementation`);
  });
}

test("the Payments screen routes every manual status through the submission boundary", () => {
  const text = source("components/stitch/payments/PaymentsStitch.tsx");
  assert.doesNotMatch(
    text,
    /schedule\.mutateAsync\(\{[\s\S]{0,400}?idempotency_key:\s*key/,
    "the screen must not build its own idempotency key outside the controller",
  );
  assert.match(text, /controller\.submit\(/);
  assert.match(text, /controller\.reconcile\(/);
  // The durable ledger is the default browser store, so a reload keeps protection.
  assert.match(text, /browserAttemptStorageAdapter\(\)/);
  // A cancellation targets the exact instruction the attempt recorded.
  assert.match(text, /instructionId: input\.instructionId/);
});

test("the Integrations screen never renders a provider state the contract cannot report", () => {
  const text = source("components/stitch/integrations/IntegrationsStitch.tsx");
  // The unsupported labels may only appear through the helper's note, not as a
  // status pill of their own.
  assert.match(text, /readConnections\(connections\)/);
  assert.doesNotMatch(text, /state === "expired"|state === "pending"|state === "failed"/);
});

test("the Billing screen states its unavailable contracts instead of drawing them", () => {
  const text = source("components/stitch/billing/BillingStitch.tsx");
  assert.match(text, /No billing history, invoice download or payment-method contract exists/);
});
