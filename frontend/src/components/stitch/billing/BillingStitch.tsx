"use client";

/**
 * Billing & Usage — transcribed from the approved Stitch frame
 * `3c87f02a4f764030b2e6d68233ac2148` ("Billing and Usage").
 *
 * Frame composition (kept 1:1):
 *   page header → provisional notice banner → two-column card grid
 *   (CURRENT SUBSCRIPTION | USAGE OVERVIEW) → "Recent Cycle Usage Summary" table.
 *
 * Data honesty rules for this screen:
 *   - Plan name, subscription status, renewal date, workspace id and document
 *     usage come from `GET /billing/subscription` and the plan catalog
 *     `GET /billing/plans`. Nothing here is authored in the component.
 *   - The reference frame is an "illustrative / provisional" enterprise
 *     prototype: it draws placeholder commercial figures ("[Provisional Plan]",
 *     "3,400 / 5,000", invoice history rows). Those values are NOT data we hold,
 *     so the corresponding cells render the frame's own honest treatment —
 *     "Pending Confirmation" / "Not reported" — instead of invented numbers.
 *   - No billing history, invoice download or payment-method contract exists in
 *     the client API surface, so the cycle table states that plainly rather than
 *     fabricating past cycles or receipts.
 *
 * Plan comparison (upgrade / downgrade) is real functionality backed by the live
 * catalog and Stripe checkout; it keeps the frame's card and table tokens.
 */

import Link from "next/link";
import type { BillingInfo, UsageSummary } from "@/types";
import type { PlanCatalogEntry } from "@/api/billing";
import { Icon } from "@/components/stitch/payments/payment-ui";
import "@/app/stitch-features.css";

const UNKNOWN = "Pending Confirmation";
const NOT_REPORTED = "Not reported";

type UpgradeablePlan = "starter" | "pro" | "business";

export interface BillingStitchProps {
  billing: BillingInfo | null;
  plans: PlanCatalogEntry[];
  workspaceId?: string | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onUpgrade: (plan: UpgradeablePlan, annual: boolean) => void;
  isCheckingOut: boolean;
  onCancel: () => void;
  isCancelling: boolean;
  annual: boolean;
  onAnnualChange: (annual: boolean) => void;
  /** Mirrors the backend `billing:manage` grant (owner only) — gates checkout and cancel. */
  canManageBilling: boolean;
  /** A denied read is a permission state, not a retryable failure. */
  isDenied?: boolean;
}

function pct(usage: UsageSummary | null | undefined) {
  if (!usage) return 0;
  const limit = Number(usage.limit);
  const used = Number(usage.used);
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(used)) return 0;
  return Math.max(0, Math.min(Math.round((used / limit) * 100), 100));
}

function seatsLabel(seats: PlanCatalogEntry["seats"] | null | undefined) {
  if (seats == null) return NOT_REPORTED;
  if (seats === "Unlimited") return "Unlimited seats";
  return `Up to ${seats} seat${seats === 1 ? "" : "s"}`;
}

function docsLabel(limit: PlanCatalogEntry["monthly_documents"] | null | undefined) {
  if (limit == null) return NOT_REPORTED;
  if (limit === "Unlimited") return "Unlimited documents / month";
  return `${limit.toLocaleString("en-GB")} documents / month`;
}

function periodEndLabel(iso: string | null | undefined) {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

const Pill = ({ tone, children }: { tone: "ok" | "warn" | "error" | "neutral"; children: React.ReactNode }) => {
  const tones = {
    ok: "bg-success-bg text-success-text",
    warn: "bg-warning-bg text-warning-text",
    error: "bg-error-bg text-error-text",
    neutral: "bg-surface-container-low text-primary-container",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full uppercase text-label-sm font-label-sm ${tones[tone]}`}>
      {children}
    </span>
  );
};

const MetaField = ({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) => (
  <div className="flex flex-col gap-1">
    <span className="text-label-sm font-label-sm text-text-secondary uppercase">{label}</span>
    <span className={`text-body-md font-body-md font-medium text-on-surface${mono ? " tabular-nums" : ""}`}>{value}</span>
  </div>
);

const CardShell = ({ children }: { children: React.ReactNode }) => (
  <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] p-6 flex flex-col justify-between gap-6">
    {children}
  </section>
);

/* ── loading / failure / no-billing states (frames 01b2cf65, 0c88a168, 2fd5a951) ── */

function LoadingState() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" aria-busy="true" aria-live="polite">
      {[0, 1].map((key) => (
        <div key={key} className="bg-surface-white rounded-xl border border-border-subtle p-6 flex flex-col gap-4">
          <div className="h-3 w-32 rounded bg-surface-container-low sf-pulse" />
          <div className="h-6 w-48 rounded bg-surface-container-low sf-pulse" />
          <div className="grid grid-cols-2 gap-4 pt-2">
            {[0, 1, 2, 3].map((cell) => (
              <div key={cell} className="h-9 rounded bg-surface-container-low sf-pulse" />
            ))}
          </div>
        </div>
      ))}
      <div className="lg:col-span-2 bg-surface-white rounded-xl border border-border-subtle p-6 flex flex-col gap-3">
        <div className="h-4 w-56 rounded bg-surface-container-low sf-pulse" />
        <div className="h-10 w-full rounded bg-surface-container-low sf-pulse" />
      </div>
      <span className="sr-only">Loading subscription plan, document usage and billing details…</span>
    </div>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] p-8 flex flex-col items-center text-center gap-4" role="alert">
      <div className="w-12 h-12 rounded-full bg-error-bg text-error-text flex items-center justify-center">
        <Icon name="cloud_off" className="text-[24px]" />
      </div>
      <h2 className="text-headline-sm font-headline-sm text-on-surface">Failed to load billing &amp; usage details</h2>
      <p className="text-body-md font-body-md text-text-secondary max-w-md">
        We could not retrieve your subscription and usage metrics from the billing service. Nothing was changed — no charge
        was attempted. Please retry.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:brightness-110 active:scale-[0.99] transition-all focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
      >
        <Icon name="refresh" className="text-[18px]" /> Retry
      </button>
      <a href="mailto:support@invoiai.com?subject=Billing%20service%20unreachable" className="inline-flex items-center gap-1.5 text-body-sm font-body-sm text-text-secondary underline underline-offset-2">
        <Icon name="support_agent" className="text-[16px]" /> Contact Support
      </a>
    </section>
  );
}

function DeniedState() {
  return (
    <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] p-8 flex flex-col items-center text-center gap-4" role="status">
      <div className="w-12 h-12 rounded-full bg-surface-container-low text-primary-container flex items-center justify-center">
        <Icon name="lock" className="text-[24px]" />
      </div>
      <h2 className="text-headline-sm font-headline-sm text-on-surface">You do not have access to billing</h2>
      <p className="text-body-md font-body-md text-text-secondary max-w-md">
        Your role in this workspace does not include the billing permission. Nothing was changed and no charge was
        attempted. Ask a workspace owner if you need access.
      </p>
    </section>
  );
}

function NoBillingState() {
  return (
    <div className="flex-1 flex items-center justify-center py-10">
      <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] px-8 py-8 w-full max-w-md flex flex-col items-center text-center gap-4">
        <div className="w-12 h-12 rounded-full bg-surface-container-low text-primary-container flex items-center justify-center">
          <Icon name="credit_card" className="text-[24px]" />
        </div>
        <h2 className="text-headline-sm font-headline-sm text-on-surface">No billing information available</h2>
        <p className="text-body-md font-body-md text-text-secondary">
          This workspace has no self-serve billing record. Subscription and entitlement changes for it are handled
          through your account team.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <a
            href="mailto:sales@invoiai.com?subject=Billing%20enquiry"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:brightness-110 transition-all focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
          >
            <Icon name="support_agent" className="text-[18px]" /> Contact Account Team
          </a>
          <Link
            href="/dashboard/work-queue"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-border-strong text-on-surface text-label-md font-label-md hover:bg-surface-container-low transition-colors"
          >
            <Icon name="inbox" className="text-[18px]" /> Return to Work Queue
          </Link>
        </div>
      </section>
    </div>
  );
}

/* ── plan comparison (real catalog + checkout) ─────────────────────────────── */

function PlanCard({
  plan, annual, isCurrent, isCheckingOut, onUpgrade, canManageBilling,
}: {
  plan: PlanCatalogEntry;
  annual: boolean;
  isCurrent: boolean;
  isCheckingOut: boolean;
  onUpgrade: () => void;
  canManageBilling: boolean;
}) {
  const price = annual ? plan.price_annual_monthly : plan.price_monthly;
  const upgradeable = plan.id === "starter" || plan.id === "pro" || plan.id === "business";

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-5 ${
        isCurrent ? "border-primary-container bg-surface-container-low/40" : "border-border-subtle bg-surface-white"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-title-md font-title-md text-on-surface">{plan.display_name}</h3>
        {isCurrent && <Pill tone="neutral">Current</Pill>}
      </div>

      {plan.contact_sales ? (
        <div className="text-headline-md font-headline-md text-on-surface">Contact us</div>
      ) : (
        <div className="flex items-baseline gap-1.5">
          <span className="text-headline-md font-headline-md text-on-surface tabular-nums">${price}</span>
          <span className="text-body-sm font-body-sm text-text-secondary">
            {plan.price_monthly === 0 ? "forever" : annual ? "/mo billed annually" : "/mo"}
          </span>
        </div>
      )}

      <ul className="flex flex-col gap-1.5 text-body-sm font-body-sm text-text-secondary">
        <li className="flex gap-1.5"><Icon name="check" className="text-[16px] text-success-text" />{docsLabel(plan.monthly_documents)}</li>
        <li className="flex gap-1.5"><Icon name="check" className="text-[16px] text-success-text" />{seatsLabel(plan.seats)}</li>
        <li className="flex gap-1.5">
          <Icon name="check" className="text-[16px] text-success-text" />
          {plan.max_matching_ways === 3 ? "2 & 3-way matching" : "2-way matching"}
        </li>
      </ul>

      <div className="mt-auto pt-3">
        {isCurrent ? (
          <span className="inline-flex items-center gap-1.5 text-body-sm font-body-sm text-text-secondary">
            <Icon name="verified_user" className="text-[16px]" /> Current plan
          </span>
        ) : plan.contact_sales ? (
          <a
            href="mailto:sales@invoiai.com?subject=Enterprise%20plan"
            className="inline-flex h-9 items-center justify-center w-full rounded-lg border border-border-strong text-label-md font-label-md text-on-surface hover:bg-surface-container-low transition-colors"
          >
            Contact sales
          </a>
        ) : upgradeable && canManageBilling ? (
          <button
            type="button"
            onClick={onUpgrade}
            disabled={isCheckingOut}
            className="inline-flex h-9 items-center justify-center w-full rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
          >
            {isCheckingOut ? "Redirecting…" : `Upgrade to ${plan.display_name}`}
          </button>
        ) : upgradeable ? (
          <span className="text-body-sm font-body-sm text-text-secondary" title="Only the workspace owner can change the subscription plan.">
            Ask the workspace owner to change plans
          </span>
        ) : (
          <span className="text-body-sm font-body-sm text-text-secondary">Included on every plan</span>
        )}
      </div>
    </div>
  );
}

/* ── the screen ───────────────────────────────────────────────────────────── */

export default function BillingStitch({
  billing, plans, workspaceId, isLoading, isError, onRetry,
  onUpgrade, isCheckingOut, onCancel, isCancelling, annual, onAnnualChange,
  canManageBilling,
  isDenied = false,
}: BillingStitchProps) {
  const usage = billing?.usage ?? null;
  const subscription = billing?.subscription;
  const currentPlanId = billing?.plan ?? subscription?.plan ?? "";
  const currentPlan = (Array.isArray(plans) ? plans : []).find((plan) => plan.id === currentPlanId) ?? null;
  const planName = currentPlan?.display_name ?? (currentPlanId ? currentPlanId.replace(/_/g, " ") : UNKNOWN);

  const statusRaw = (subscription?.status ?? "").toLowerCase();
  const cancelling = Boolean(subscription?.cancel_at_period_end);
  const hasSubscription = Boolean(subscription);
  const statusLabel = !hasSubscription
    ? "No active subscription"
    : cancelling
      ? "Cancels at period end"
      : statusRaw === "active" || statusRaw === "trialing"
        ? "Active"
        : statusRaw === "past_due" || statusRaw === "unpaid"
          ? "Payment overdue"
          : statusRaw || "Unknown";
  const statusTone = !hasSubscription ? "neutral" : cancelling ? "warn" : statusRaw === "past_due" || statusRaw === "unpaid" ? "error" : "ok";

  const renewal = periodEndLabel(subscription?.current_period_end);
  const usagePct = pct(usage);
  const limitReached = Boolean(usage?.limit_reached) || usagePct >= 100;
  const commercialTerms = currentPlan?.contact_sales ? "Enterprise agreement" : currentPlan ? "Self-serve subscription" : UNKNOWN;

  const provisionalFields = [
    !hasSubscription,
    subscription?.current_period_end == null,
    !usage,
  ].some(Boolean);

  // Enterprise-managed is never inferred: this contract reports a subscription row
  // or nothing, and a missing row is not evidence of an enterprise agreement. The
  // absence of a subscription renders as "No active subscription" with the plan the
  // service reports; the catalogue's `contact_sales` stays a pricing attribute.
  const hasRecord = Boolean(billing);

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen flex flex-col">
        <div className="p-6 lg:p-8 max-w-6xl w-full mx-auto flex flex-col gap-6 flex-1">
          {/* Page header */}
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex flex-col gap-1">
              <h1 className="text-headline-lg font-headline-lg text-on-surface">Billing and Usage</h1>
              <p className="text-body-md font-body-md text-text-secondary">
                View your workspace subscription status, usage metrics, and billing details.
              </p>
            </div>
          </div>

          {/* Notice banner — the approved frame opens with one. Its tone follows the data:
              warning when a field is unconfirmed, neutral when everything shown is reported. */}
          {!isLoading && !isError && hasRecord && (
            <div
              className={`flex items-start sm:items-center gap-3 px-4 py-3.5 rounded-xl border border-border-subtle ${
                provisionalFields ? "bg-warning-bg text-warning-text" : "bg-surface-container-low text-text-secondary"
              }`}
              role="status"
            >
              <Icon name="info" className="text-[20px] shrink-0 mt-0.5 sm:mt-0" />
              <p className="text-body-md font-body-md font-medium">
                {provisionalFields
                  ? `Some commercial terms are not confirmed by the billing service yet. Fields it does not report read “${UNKNOWN}” rather than showing an estimate.`
                  : "Subscription, renewal and document usage below are reported by the billing service for this workspace."}
              </p>
            </div>
          )}

          {/* Allowance exhausted — the backend refuses new document reservations in this
              state (`usage_service.check_document_limit`), so say so rather than only
              colouring the progress bar. Frame `f7c707df…` draws this state. */}
          {!isLoading && !isError && hasRecord && limitReached && (
            <div className="flex items-start sm:items-center gap-3 px-4 py-3.5 rounded-xl border border-error-container bg-error-bg text-error-text" role="alert">
              <Icon name="error" className="text-[20px] shrink-0 mt-0.5 sm:mt-0" />
              <p className="text-body-md font-body-md font-medium">
                Monthly document allowance reached. New uploads and inbound invoice email are refused until the
                allowance resets or the plan changes — nothing already processed is affected.
              </p>
            </div>
          )}

          {isLoading ? (
            <LoadingState />
          ) : isDenied ? (
            <DeniedState />
          ) : isError ? (
            <ErrorState onRetry={onRetry} />
          ) : !hasRecord ? (
            <NoBillingState />
          ) : (
            <>
              {/* Two-column layout */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Card 1 — current subscription */}
                <CardShell>
                  <div className="flex flex-col gap-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex flex-col gap-1 min-w-0">
                        <span className="text-label-sm font-label-sm text-text-secondary uppercase">Current Subscription</span>
                        <h2 className="text-headline-md font-headline-md text-on-surface capitalize truncate">{planName}</h2>
                      </div>
                      <Pill tone={statusTone as "ok" | "warn" | "error" | "neutral"}>
                        {statusTone === "ok" && <Icon name="check_circle" className="text-[14px]" />}
                        {statusLabel}
                      </Pill>
                    </div>

                    <div className="border-t border-border-subtle pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <MetaField label="Billing cycle" value={NOT_REPORTED} />
                      <MetaField label="Next renewal" value={renewal ?? UNKNOWN} />
                      <MetaField label="Workspace ID" value={workspaceId || NOT_REPORTED} mono />
                      <MetaField label="Commercial terms" value={commercialTerms} />
                    </div>

                    {cancelling && (
                      <p className="text-body-sm font-body-sm text-warning-text flex items-start gap-1.5">
                        <Icon name="info" className="text-[16px] shrink-0 mt-0.5" />
                        This subscription cancels at the end of the current period. Access continues until then.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-3">
                    <div className="px-4 py-3 rounded-lg bg-page-bg border border-border-subtle flex items-center gap-3">
                      <Icon name="verified_user" className="text-[18px] text-text-secondary shrink-0" />
                      <p className="text-body-sm font-body-sm text-text-secondary">
                        {currentPlan?.contact_sales
                          ? "Plan modifications and commercial terms are managed through your designated account representative."
                          : "Upgrades take effect immediately; a cancellation keeps access until the end of the paid period."}
                      </p>
                    </div>

                    {canManageBilling && hasSubscription && !cancelling && currentPlanId !== "free" && statusRaw === "active" && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm("Cancel your subscription? You keep access until the end of your billing period.")) onCancel();
                        }}
                        disabled={isCancelling}
                        className="self-start text-body-sm font-body-sm text-error-text underline underline-offset-2 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-primary-container rounded"
                      >
                        {isCancelling ? "Cancelling…" : "Cancel subscription at period end"}
                      </button>
                    )}
                  </div>
                </CardShell>

                {/* Card 2 — usage overview */}
                <CardShell>
                  <div className="flex flex-col gap-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex flex-col gap-1">
                        <span className="text-label-sm font-label-sm text-text-secondary uppercase">Usage Overview</span>
                        <h2 className="text-headline-md font-headline-md text-on-surface">Monthly Allowance</h2>
                      </div>
                      <Pill tone={limitReached ? "error" : "neutral"}>{usage?.month || "Current cycle"}</Pill>
                    </div>

                    <div className="flex flex-col gap-2.5 p-4 rounded-xl bg-page-bg border border-border-subtle">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-title-sm font-title-sm text-on-surface">Documents Processed</span>
                        <span className="text-financial-amount-lg font-financial-amount-lg text-on-surface tabular-nums">{usagePct}%</span>
                      </div>
                      <div
                        className="w-full h-2.5 bg-surface-container rounded-full overflow-hidden"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={usagePct}
                        aria-label={`Documents processed: ${usagePct}% of the monthly allowance`}
                      >
                        <div
                          className={`h-full rounded-full ${limitReached ? "bg-error" : "bg-primary-container"}`}
                          style={{ width: `${usagePct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-body-sm font-body-sm text-text-secondary">
                        <span>{limitReached ? "Monthly allowance reached" : `${usagePct}% of your monthly allowance`}</span>
                        <span className="tabular-nums font-medium text-on-surface">
                          {(usage?.used ?? 0).toLocaleString("en-GB")} / {(usage?.limit ?? 0).toLocaleString("en-GB")}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1 p-3 rounded-lg border border-border-subtle">
                        <span className="text-label-sm font-label-sm text-text-secondary uppercase">Seat entitlement</span>
                        <span className="text-financial-amount-md font-financial-amount-md text-on-surface tabular-nums">{seatsLabel(currentPlan?.seats)}</span>
                      </div>
                      <div className="flex flex-col gap-1 p-3 rounded-lg border border-border-subtle">
                        <span className="text-label-sm font-label-sm text-text-secondary uppercase">Documents remaining</span>
                        <span className="text-financial-amount-md font-financial-amount-md text-on-surface tabular-nums">
                          {(usage?.remaining ?? 0).toLocaleString("en-GB")}
                        </span>
                      </div>
                    </div>
                  </div>
                </CardShell>
              </div>

              {/* Cycle summary table */}
              <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] overflow-hidden">
                <div className="px-6 py-4 border-b border-border-subtle flex items-center justify-between gap-4 flex-wrap">
                  <div className="flex flex-col gap-0.5">
                    <h3 className="text-title-md font-title-md text-on-surface">Recent Cycle Usage Summary</h3>
                    <p className="text-body-sm font-body-sm text-text-secondary">Document volume for the current billing cycle</p>
                  </div>
                  <Pill tone="warn">Partial history</Pill>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="h-10 bg-page-bg border-b border-border-subtle">
                        <th className="px-6 text-label-sm font-label-sm text-text-secondary uppercase">Billing Period</th>
                        <th className="px-6 text-label-sm font-label-sm text-text-secondary uppercase text-right">Documents Processed</th>
                        <th className="px-6 text-label-sm font-label-sm text-text-secondary uppercase text-right">Documents Remaining</th>
                        <th className="px-6 text-label-sm font-label-sm text-text-secondary uppercase text-right">Allowance Used</th>
                        <th className="px-6 text-label-sm font-label-sm text-text-secondary uppercase">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      <tr className="h-12 hover:bg-page-bg transition-colors">
                        <td className="px-6 text-body-md font-body-md font-medium text-on-surface">{usage?.month || "Current cycle"}</td>
                        <td className="px-6 text-financial-amount-md font-financial-amount-md text-on-surface text-right tabular-nums">
                          {(usage?.used ?? 0).toLocaleString("en-GB")}
                        </td>
                        <td className="px-6 text-financial-amount-md font-financial-amount-md text-on-surface text-right tabular-nums">
                          {(usage?.remaining ?? 0).toLocaleString("en-GB")}
                        </td>
                        <td className="px-6 text-financial-amount-md font-financial-amount-md text-on-surface text-right tabular-nums">{usagePct}%</td>
                        <td className="px-6">
                          {limitReached ? <Pill tone="error">Limit reached</Pill> : <Pill tone="neutral">In progress</Pill>}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="px-6 py-3 border-t border-border-subtle flex items-start gap-2">
                  <Icon name="info" className="text-[16px] text-text-secondary shrink-0 mt-0.5" />
                  <p className="text-body-sm font-body-sm text-text-secondary">
                    Earlier cycles, invoices and receipts are not available from the billing service yet, so no past-cycle
                    figures or downloadable invoices are shown here.
                  </p>
                </div>
              </section>
            </>
          )}

          {/* Plan comparison — live catalog, real checkout. Not offered to a
              workspace with no self-serve billing record (frame `2fd5a951…`). */}
          {!isError && hasRecord && (isLoading || plans.length > 0) && (
            <section className="bg-surface-white rounded-xl border border-border-subtle shadow-[0_1px_2px_rgba(16,21,45,0.06)] p-6 flex flex-col gap-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-title-md font-title-md text-on-surface">Plan comparison</h3>
                  <p className="text-body-sm font-body-sm text-text-secondary">
                    Prices and limits are read from the live plan catalog — the same figures checkout charges.
                    {canManageBilling
                      ? ""
                      : " Only the workspace owner can change the subscription plan."}
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-page-bg p-1" role="group" aria-label="Billing period">
                  <button
                    type="button"
                    onClick={() => onAnnualChange(false)}
                    aria-pressed={!annual}
                    className={`h-7 px-3 rounded-full text-label-md font-label-md transition-colors ${!annual ? "bg-surface-white text-on-surface shadow-sm" : "text-text-secondary"}`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => onAnnualChange(true)}
                    aria-pressed={annual}
                    className={`h-7 px-3 rounded-full text-label-md font-label-md transition-colors ${annual ? "bg-surface-white text-on-surface shadow-sm" : "text-text-secondary"}`}
                  >
                    Annual
                  </button>
                </div>
              </div>

              {isLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4" aria-busy="true">
                  {[0, 1, 2, 3, 4].map((key) => (
                    <div key={key} className="h-48 rounded-xl bg-surface-container-low sf-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                  {plans.map((plan) => (
                    <PlanCard
                      key={plan.id}
                      plan={plan}
                      annual={annual}
                      isCurrent={plan.id === currentPlanId}
                      isCheckingOut={isCheckingOut}
                      canManageBilling={canManageBilling}
                      onUpgrade={() => {
                        if (plan.id === "starter" || plan.id === "pro" || plan.id === "business") onUpgrade(plan.id, annual);
                      }}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
