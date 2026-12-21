"use client";

/**
 * AP Rules, Approval Limits & Governance — /dashboard/settings/ap-rules
 * Composition transcribed from the approved Stitch frame `58dc1bc1…`.
 *
 * Data honesty rules:
 *   - Tier authority is derived from what each member record actually reports
 *     (`spending_limit`, `payment_approval_limit`, `supervisor_id`). A member
 *     with no reported limit is shown as unlimited, which matches what the
 *     routing engine does with a null limit.
 *   - Routing rules, approval groups and pooled members are read and written
 *     through the AP contracts — the same hooks the legacy page used.
 *   - The frame's section 2 (matching variance & tolerances) and section 3
 *     (automated GL coding rules) have no customer contract, so those tabs say
 *     so instead of drawing the prototype's thresholds and mappings.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  useAPSummary,
  useApprovalGroups,
  useApprovalRules,
  useOrgMembers,
} from "@/hooks/useAP";
import { Icon } from "@/components/stitch/payments/payment-ui";
import {
  ApprovalGroupsPanel,
  AuthorityTiersPanel,
  EditThresholdDialog,
  NewRuleDialog,
  RoutingRulesPanel,
  SectionNotice,
  SectionPanel,
} from "@/components/stitch/settings/APRulesPanels";
import type { AuthorityTier } from "@/components/stitch/settings/APRulesPanels";
import type { OrgMember } from "@/api/members";
import type { ApprovalRuleScope } from "@/api/ap";
import "@/app/stitch-features.css";

const LABEL = "text-[11px] font-semibold uppercase tracking-wider text-text-secondary";
const BUTTON_PRIMARY =
  "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm shadow-sm hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2";
const BUTTON_QUIET =
  "inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-lg bg-surface-white text-on-surface text-title-sm font-title-sm shadow-sm hover:bg-surface-container-low transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container";

type Tab = "authority" | "matching" | "coding";

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "authority", label: "Approval Limits & Tier Authority", icon: "verified_user" },
  { key: "matching", label: "Matching Variance & Tolerances", icon: "rule" },
  { key: "coding", label: "Automated GL & Chart of Accounts", icon: "account_tree" },
];

/** One authority tier per distinct (invoice, payment) limit pair members actually hold. */
function distinctTiers(members: OrgMember[]): AuthorityTier[] {
  const seen = new Map<string, AuthorityTier>();
  members.forEach((member) => {
    const invoice = member.spending_limit ?? null;
    const payment = member.payment_approval_limit ?? null;
    const key = `${invoice ?? "any"}|${payment ?? "any"}`;
    const entry = seen.get(key) ?? { invoice, payment, members: [] };
    entry.members.push(member);
    seen.set(key, entry);
  });
  return [...seen.values()].sort(
    (a, b) => (a.invoice ?? Number.MAX_SAFE_INTEGER) - (b.invoice ?? Number.MAX_SAFE_INTEGER),
  );
}

export default function APRulesStitch() {
  const members = useOrgMembers();
  const billRules = useApprovalRules("bill");
  const paymentRules = useApprovalRules("payment");
  const groups = useApprovalGroups();
  const summary = useAPSummary();
  const currency = summary.data?.currency ?? null;

  const [tab, setTab] = useState<Tab>("authority");
  const [ruleScope, setRuleScope] = useState<ApprovalRuleScope>("bill");
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [editTier, setEditTier] = useState<AuthorityTier | null>(null);

  const tiers = useMemo(() => distinctTiers(members.data ?? []), [members.data]);
  const activeRules = useMemo(
    () => [...(billRules.data ?? []), ...(paymentRules.data ?? [])].filter((rule) => rule.is_active).length,
    [billRules.data, paymentRules.data],
  );
  const rules = ruleScope === "bill" ? billRules : paymentRules;

  const goToSection = (key: Tab) => {
    setTab(key);
    document.getElementById(`ap-rules-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;
  const membersDenied = statusOf(members.error) === 403;
  const rulesDenied = statusOf(rules.error) === 403;

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen flex flex-col">
        <div className="px-6 pb-8 pt-0 flex flex-col">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 h-[18px] text-body-sm font-body-sm text-text-secondary"
          >
            <span>Administration</span>
            <Icon name="chevron_right" className="text-[16px]" />
            <Link
              href="/dashboard/settings"
              className="hover:text-on-surface rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
            >
              Settings
            </Link>
            <Icon name="chevron_right" className="text-[16px]" />
            <span className="text-title-sm font-title-sm text-primary-container">AP Rules &amp; Settings</span>
          </nav>

          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <Link href="/integrations" className={BUTTON_QUIET}>
              <Icon name="sync" className="text-[18px] text-secondary" /> Sync with ERP / Chart of Accounts
            </Link>
            <button
              type="button"
              onClick={() => setRuleFormOpen(true)}
              disabled={membersDenied}
              className={BUTTON_PRIMARY}
            >
              <Icon name="add_circle" className="text-[18px]" /> Add New Rule
            </button>
          </div>

          <div className="mt-3 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
            <div className="min-w-0">
              <h1 className="text-headline-lg font-headline-lg text-on-surface tracking-tight">
                AP Rules, Approval Limits &amp; Governance
              </h1>
              <p className="mt-1 max-w-[560px] text-body-md font-body-md text-text-secondary">
                Configure signing thresholds, routing rules and pooled approval groups. Every decision
                below is evaluated in priority order by the AP routing engine.
              </p>
            </div>
            <div className="flex flex-wrap items-stretch gap-2.5 shrink-0">
              <div className="flex items-center gap-2.5 px-4 py-2 rounded-xl bg-surface-white shadow-sm">
                <Icon name="grading" className="text-[18px] text-primary-container" />
                <span className="flex flex-col">
                  <span className={LABEL}>Enforced limits</span>
                  <span className="text-title-sm font-title-sm text-on-surface">
                    {members.isLoading ? "—" : `${tiers.length} Tier${tiers.length === 1 ? "" : "s"} active`}
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-2.5 px-4 py-2 rounded-xl bg-surface-white shadow-sm">
                <Icon name="alt_route" className="text-[18px] text-secondary" />
                <span className="flex flex-col">
                  <span className={LABEL}>Active rules</span>
                  <span className="text-title-sm font-title-sm text-on-surface">
                    {billRules.isLoading || paymentRules.isLoading ? "—" : String(activeRules)}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-2.5">
            <div
              className="flex items-center gap-1.5 overflow-x-auto sf-scroll-hide"
              role="tablist"
              aria-label="AP rules sections"
            >
              {TABS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.key}
                  onClick={() => goToSection(entry.key)}
                  className={`h-9 px-3.5 rounded-lg inline-flex items-center gap-2 whitespace-nowrap text-title-sm font-title-sm transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container ${
                    tab === entry.key
                      ? "bg-primary-container text-on-primary shadow-sm"
                      : "bg-surface-white text-text-secondary hover:bg-surface-container-low hover:text-on-surface"
                  }`}
                >
                  <Icon name={entry.icon} className="text-[16px]" />
                  {entry.label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg bg-warning-bg text-warning-text">
              <Icon name="lock" className="text-[16px]" />
              <span className="text-label-sm font-label-sm">
                Compliance governance lock: approval limits and routing rules are audited server-side.
              </span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-5 items-start">
            <div className="flex flex-col gap-5 min-w-0">
              <div id="ap-rules-authority" className="scroll-mt-4">
                <AuthorityTiersPanel
                  members={members}
                  tiers={tiers}
                  currency={currency}
                  denied={membersDenied}
                  onEdit={setEditTier}
                  onConfigurePool={() => goToSection("authority")}
                />
              </div>

              <div id="ap-rules-matching" className="scroll-mt-4">
                <SectionPanel
                  icon="rule"
                  title="2. Matching Variance & Discrepancy Tolerances"
                  subtitle="Two-way and three-way match tolerances are enforced by the matching service on every invoice."
                >
                  <SectionNotice tone="neutral">
                    Price and quantity tolerance thresholds are not exposed by the customer API, so no tolerance is
                    shown or editable here. The matching service still enforces the organisation&apos;s configured
                    tolerances — open an invoice in the Work Queue to see the variance it recorded.
                  </SectionNotice>
                </SectionPanel>
              </div>

              <div id="ap-rules-coding" className="scroll-mt-4">
                <SectionPanel
                  icon="account_tree"
                  title="3. Automated GL & Chart of Accounts"
                  subtitle="Invoices are coded against the chart of accounts your organisation has published."
                >
                  <SectionNotice tone="neutral">
                    Automatic GL coding rules and their confidence scores are not exposed by the customer API. The
                    accounts themselves are, so coding is configured on the chart of accounts page and the lines AP may
                    post to are never invented here.
                  </SectionNotice>
                  <div className="mt-3">
                    <Link href="/dashboard/settings/accounting" className={BUTTON_QUIET}>
                      <Icon name="book" className="text-[18px] text-secondary" /> Open chart of accounts
                    </Link>
                  </div>
                </SectionPanel>
              </div>

              <RoutingRulesPanel
                scope={ruleScope}
                onScopeChange={setRuleScope}
                rules={rules}
                denied={rulesDenied}
                onAdd={() => setRuleFormOpen(true)}
              />
              <ApprovalGroupsPanel groups={groups} />
            </div>

            <aside className="flex flex-col gap-4">
              <SectionPanel
                icon="policy"
                title="Governance & SOX audit trail"
                subtitle="Every limit and routing change is recorded by the AP audit service."
                actions={
                  <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
                    SOX compliant
                  </span>
                }
              >
                <SectionNotice tone="neutral">
                  The audit-log contract is not exposed to the customer client yet, so no modification entries are drawn
                  here. Limits and routing rules changed on this page are written through the audited AP endpoints.
                </SectionNotice>
              </SectionPanel>

              <SectionPanel icon="info" title="Product boundary">
                <p className="text-body-sm font-body-sm text-text-secondary">
                  InvoiAI evaluates routing, variance and approval chains. Final disbursement authority and the General
                  Ledger remain in the connected ERP, which stays the system of record for postings.
                </p>
              </SectionPanel>
            </aside>
          </div>
        </div>
      </div>

      {ruleFormOpen && (
        <NewRuleDialog
          scope={ruleScope}
          groups={groups.data ?? []}
          members={members.data ?? []}
          onClose={() => setRuleFormOpen(false)}
          onSaved={() => undefined}
        />
      )}

      {editTier && (
        <EditThresholdDialog
          tier={editTier}
          tiers={tiers}
          currency={currency}
          onClose={() => setEditTier(null)}
        />
      )}
    </div>
  );
}
