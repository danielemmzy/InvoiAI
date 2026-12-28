"use client";

import { useEffect, useMemo, useState } from "react";

import { LoadingState, SelectField, TextField, StatusBadge, UnavailableDataState } from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";
import { useReconciliationCaseDetailQuery } from "@/hooks/useReconciliationRead";
import { caseIdOf } from "@/lib/reconciliationRead";
import {
  advancePosition,
  invoiceHasApplication,
  proposeAllocation,
} from "@/lib/sriAdvanceAllocation";
import { compareStatementLines, comparisonLabel, tallyComparisons } from "@/lib/sriStatementCompare";
import { subtractExact } from "@/lib/sriDecimal";
import { acceptedDeliveryEstimate, existingAccrualState } from "@/lib/sriDeliveryVariance";
import {
  SYNTHETIC_ADVANCE,
  SYNTHETIC_CLAIM,
  SYNTHETIC_DELIVERY,
  SYNTHETIC_RECOMMENDATION,
  SYNTHETIC_REFUND,
  SYNTHETIC_STATEMENT,
} from "@/lib/sriFixtures";
import { SriDependencyNotice, SriFacts, SriNote, SriPanel, SriRecommendationPanel, SriSynthetic } from "./SriBoards";
import "./sri-boards.css";

/**
 * The reconciliation detail boards: a deposit request (SRI-02R), an advance
 * allocation case (SRI-03), a supplier claim (SRI-05A), an expected credit /
 * refund case (SRI-05), a delivery-versus-invoice discrepancy (SRI-07), a
 * statement comparison (SRI-09) and the typed evidence import (SRI-11).
 *
 * Every one of these boards reads the mounted read contract where it answers. A
 * figure the read cannot supply is drawn from a fixture that is labelled
 * synthetic beside it — and the action that would record it is disabled with the
 * exact contract it needs named in the note.
 */

function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return now;
}

/** SRI-02R — Review deposit request / record advance. */
export function SriDepositRequestBoard({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const entry = detail.data?.case ?? null;
  const currency = SYNTHETIC_ADVANCE.currency;
  const position = advancePosition({
    advance_id: SYNTHETIC_ADVANCE.case_id,
    currency,
    recorded_amount: SYNTHETIC_ADVANCE.recorded_advance,
    state: "recorded_not_confirmed_available",
    applications: SYNTHETIC_ADVANCE.applications,
  });

  return (
    <BoardPage
      title="Review deposit request"
      subtitle="An unpaid request, a recorded payment and an actually available advance are three different facts."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Needs the tracking contract — nothing can be saved yet">
            Back
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the tracking contract">
            Mark awaiting evidence
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the tracking contract">
            Link verified recorded advance
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Needs the tracking contract — no review is saved from this screen">
            Save reviewed request
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: "/dashboard/ap/reconciliation/advances" }}
    >
      <SriDependencyNotice board="SRI-02R" />

      {detail.isLoading ? (
        <LoadingState title="Reading the deposit request" />
      ) : detail.isError && !entry ? (
        <UnavailableDataState
          title="This request could not be read"
          body="The case read answered nothing, so no request detail is stated."
        />
      ) : null}

      <div className="sri-panels">
        <SriPanel title="Request evidence" testId="sri-request-evidence">
          <SriFacts
            facts={[
              { label: "Case", value: entry ? entry.case_type : SYNTHETIC_ADVANCE.case_id },
              { label: "Source type", value: "Pro forma / deposit request" },
              { label: "Supplier", value: entry?.supplier_name ?? SYNTHETIC_ADVANCE.supplier },
              { label: "Purchase order", value: SYNTHETIC_ADVANCE.purchase_order },
            ]}
          />
          <SriSynthetic what="deposit request evidence" />
        </SriPanel>

        <SriPanel title="Review" testId="sri-deposit-review">
          <BoardFormGrid>
            <BoardField label="Requested deposit">
              <input className="v3-input" value={`${currency} ${SYNTHETIC_ADVANCE.requested_deposit}`} readOnly />
            </BoardField>
            <BoardField label="Recorded transaction">
              <input className="v3-input" value="Recorded — not confirmed available" readOnly />
            </BoardField>
            <SelectField
              label="Accounting mapping"
              name="mapping"
              value=""
              options={[
                { value: "", label: "Not decided — blocks any allocation" },
                { value: "prepaid", label: "Prepaid asset (needs owner approval)" },
                { value: "ap_credit", label: "AP credit (needs owner approval)" },
              ]}
              onChange={() => undefined}
              disabled
            />
            <BoardField label="Availability">
              <input className="v3-input" value={position.remaining ? `${currency} ${position.remaining} unapplied` : "Not established"} readOnly />
            </BoardField>
          </BoardFormGrid>
          <SriNote>
            Classifying a document as a deposit request does not create a final bill and does not create a payment. No
            accounting mapping has been approved, so an allocation stays blocked.
          </SriNote>
        </SriPanel>
      </div>
    </BoardPage>
  );
}

/** SRI-03 — Advance allocation case. */
export function SriAdvanceCaseBoard({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const now = useNow();
  const entry = detail.data?.case ?? null;
  const applications = SYNTHETIC_ADVANCE.applications;
  const position = advancePosition({
    advance_id: SYNTHETIC_ADVANCE.case_id,
    currency: SYNTHETIC_ADVANCE.currency,
    recorded_amount: SYNTHETIC_ADVANCE.recorded_advance,
    state: "recorded_not_confirmed_available",
    applications,
  });
  // The proposal is for the next final invoice that has no application yet — the
  // two earlier invoices already consumed GBP 5,500 of the GBP 6,000 advance.
  const invoice = SYNTHETIC_ADVANCE.invoices.find((entry) => !invoiceHasApplication(position, entry.invoice_id, applications)) ?? SYNTHETIC_ADVANCE.invoices[SYNTHETIC_ADVANCE.invoices.length - 1];
  const proposal = useMemo(
    () =>
      proposeAllocation(
        position,
        { invoice_id: invoice.invoice_id, invoice_amount: invoice.amount, currency: SYNTHETIC_ADVANCE.currency },
        applications,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position.recorded, position.remaining],
  );
  const alreadyApplied = invoiceHasApplication(position, invoice.invoice_id, applications);

  return (
    <BoardPage
      title="Advance allocation case"
      subtitle="An evidence-led recommendation with deterministic accounting arithmetic. Nothing is applied from this screen."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/advances">Back</BoardLinkAction>
          <BoardSecondaryAction disabled title="Needs the allocation contract">
            Mark needs evidence
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the allocation contract">
            Edit proposed allocation
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Phase 3 — a guarded, approved allocation contract is required">
            Approve recommendation
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: "/dashboard/ap/reconciliation/advances" }}
    >
      <SriDependencyNotice board="SRI-03" />

      {detail.isLoading ? <LoadingState title="Reading the advance case" /> : null}

      <div className="sri-panels">
        <SriPanel title="Evidence" testId="sri-advance-evidence">
          <SriFacts
            facts={[
              { label: "Advance source", value: `${SYNTHETIC_ADVANCE.purchase_order} · ${SYNTHETIC_ADVANCE.supplier}` },
              { label: "Final invoice", value: invoice.invoice_id },
              { label: "Recorded advance", value: `${SYNTHETIC_ADVANCE.currency} ${SYNTHETIC_ADVANCE.recorded_advance}`, figure: true },
              { label: "Applications counted", value: position.counted.map((row) => `${row.application_id} ${SYNTHETIC_ADVANCE.currency} ${row.amount}`).join(" · ") || "none" },
              { label: "Remaining advance", value: position.remaining ? `${SYNTHETIC_ADVANCE.currency} ${position.remaining}` : "Not established", figure: true },
            ]}
          />
          <SriSynthetic what="advance evidence" />
        </SriPanel>

        <SriPanel title="Allocation result" testId="sri-allocation-result">
          <SriFacts
            facts={[
              { label: "Agreed application", value: alreadyApplied ? "Already applied to this invoice" : proposal.proposed_application ? `${SYNTHETIC_ADVANCE.currency} ${proposal.proposed_application}` : "Not proposed", figure: true },
              { label: "Proposed payable", value: proposal.proposed_payable ? `${SYNTHETIC_ADVANCE.currency} ${proposal.proposed_payable}` : "Not established", figure: true },
              { label: "Remaining advance", value: proposal.remaining_after !== null ? `${SYNTHETIC_ADVANCE.currency} ${proposal.remaining_after}` : "Not established", figure: true },
            ]}
          />
          <SriNote>
            The same advance is never deducted twice: each application is counted once, and an invoice that already
            carries an application is refused rather than re-consuming the advance. The proposal is arithmetic — it is
            not applied, reserved or posted.
          </SriNote>
          {entry ? (
            <p className="sri-panel-note">
              Read case <code>{caseIdOf(entry) ?? caseId}</code> · {entry.amount_state.replaceAll("_", " ")}
            </p>
          ) : null}
        </SriPanel>
      </div>

      <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
        <SriRecommendationPanel
          candidate={{ ...SYNTHETIC_RECOMMENDATION, case_id: caseIdOf(entry) ?? SYNTHETIC_RECOMMENDATION.case_id, evidence_observed_at: detail.data?.observed_at ?? null }}
          now={now}
        />
      </div>
    </BoardPage>
  );
}

/** The claim form shared by SRI-05A (new claim) and its read-only dependency state. */
function ClaimForm({ testId }: { testId: string }) {
  return (
    <div className="sri-panels" data-testid={testId}>
      <SriPanel title="Claim" note="A claim creates a tracking case only. It creates no vendor credit and no journal.">
        <BoardFormGrid>
          <BoardField label="Supplier">
            <input className="v3-input" value="" placeholder="Select a supplier" readOnly />
          </BoardField>
          <BoardField label="Source bill">
            <input className="v3-input" value="" placeholder="An existing bill in this workspace" readOnly />
          </BoardField>
          <SelectField
            label="Claim type"
            name="claim-type"
            value="expected_credit"
            options={[
              { value: "expected_credit", label: "Expected credit" },
              { value: "refund_requested", label: "Refund requested" },
            ]}
            onChange={() => undefined}
          />
          <BoardField label="Amount">
            <input className="v3-input" value="" placeholder="Leave empty when it is not known" readOnly />
          </BoardField>
          <BoardField label="Currency">
            <input className="v3-input" value="" placeholder="GBP / USD / EUR" readOnly />
          </BoardField>
          <BoardField label="Reason">
            <input className="v3-input" value="" placeholder="Why the claim exists" readOnly />
          </BoardField>
          <BoardField label="Return reference">
            <input className="v3-input" value="" placeholder="RMA reference" readOnly />
          </BoardField>
          <BoardField label="Expected response date">
            <input className="v3-input" value="" placeholder="YYYY-MM-DD" readOnly />
          </BoardField>
        </BoardFormGrid>
        <SriNote>
          A missing amount stays unknown — it is never recorded as zero. Creating this claim needs the tracking
          contract, so the action below is closed.
        </SriNote>
      </SriPanel>
    </div>
  );
}

/** SRI-05A — Record a supplier claim. */
export function SriClaimFormBoard() {
  return (
    <BoardPage
      title="Record a supplier claim"
      subtitle="Create a tracked expected credit or refund case without creating a vendor credit."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/credits">Cancel</BoardLinkAction>
          <BoardPrimaryAction disabled title="Needs the claims contract — no claim is created from this screen">
            Create tracking case
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Cancel", href: "/dashboard/ap/reconciliation/credits" }}
    >
      <SriDependencyNotice board="SRI-05A" />
      <ClaimForm testId="sri-claim-form" />
    </BoardPage>
  );
}

/** SRI-05 — Expected credit / refund case. */
export function SriCreditCaseBoard({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const now = useNow();
  const claim = SYNTHETIC_CLAIM;
  const openAmount = useMemo(() => {
    if (!claim.promised_amount || !claim.received_amount) return null;
    return subtractExact(claim.promised_amount, claim.received_amount);
  }, [claim.promised_amount, claim.received_amount]);

  return (
    <BoardPage
      title="Expected credit case"
      subtitle="Compare the claim, the supplier response, the credit note received and the booked ledger record."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/credits">Back</BoardLinkAction>
          <BoardSecondaryAction disabled title="Needs the claim-lifecycle contract">
            Record refund reference
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the claim-events contract">
            Mark supplier response
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Needs the claim-events contract">
            Link received credit note
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: "/dashboard/ap/reconciliation/credits" }}
    >
      <SriDependencyNotice board="SRI-05" />

      {detail.isLoading ? <LoadingState title="Reading the credit case" /> : null}

      <div className="sri-panels">
        <SriPanel title="Evidence trail" testId="sri-claim-evidence">
          <SriFacts
            facts={[
              { label: "Claim", value: `${claim.claim_id} · ${claim.currency} ${claim.claimed_amount}`, figure: true },
              { label: "Source bill", value: `${claim.source_bill} · ${claim.supplier}` },
              { label: "Reason", value: `${claim.reason} · ${claim.return_reference}` },
              { label: "Supplier response", value: claim.promised_amount ? `Promised ${claim.currency} ${claim.promised_amount}` : "Not stated" },
              { label: "Actual note / refund", value: claim.received_note ? `${claim.received_note} received and booked · ${claim.currency} ${claim.received_amount}` : "Nothing received yet" },
            ]}
          />
          <SriSynthetic what="expected credit case" />
        </SriPanel>

        <SriPanel title="Open amount" testId="sri-open-amount">
          <SriFacts
            facts={[
              { label: "Claimed", value: `${claim.currency} ${claim.claimed_amount}`, figure: true },
              { label: "Credited", value: claim.received_amount ? `${claim.currency} ${claim.received_amount}` : "Nothing received", figure: true },
              { label: "Open amount", value: openAmount ? `${claim.currency} ${openAmount}` : "Not established", figure: true },
              { label: "Cash refund", value: "Not established — a promised refund is not cash", figure: false },
            ]}
          />
          <SriNote>
            An expectation never reduces the payable automatically, and a supplier promise is a response rather than a
            booked credit. The open amount is exact arithmetic over the two stated figures only.
          </SriNote>
        </SriPanel>
      </div>

      <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
        <SriPanel title="Refund reference" testId="sri-refund-reference">
          <SriFacts
            facts={[
              { label: "Reference", value: SYNTHETIC_REFUND.claim_id },
              { label: "Requested", value: `${SYNTHETIC_REFUND.currency} ${SYNTHETIC_REFUND.claimed_amount}`, figure: true },
              { label: "Cash received", value: "Not established", figure: true },
            ]}
          />
          <SriSynthetic what="refund evidence" />
        </SriPanel>
        <SriRecommendationPanel
          candidate={{
            recommendation_id: "REC-SYN-CLAIM",
            case_id: caseId || claim.claim_id,
            discrepancy: "The expected credit is partly covered by a received credit note.",
            why_it_matters: "The remaining expectation is not a booked credit, so the payable has not been reduced for it.",
            impact: openAmount
              ? { amount: openAmount, currency: claim.currency, state: "unavailable" }
              : null,
            citations: [
              { source_kind: "invoice", source_id: claim.source_bill, content_sha256: "c1".repeat(32) },
              { source_kind: "credit_note", source_id: claim.received_note ?? "none", content_sha256: "c2".repeat(32) },
            ],
            evidence_version: "d".repeat(64),
            evidence_observed_at: detail.data?.observed_at ?? null,
            confidence: "medium",
            recommended_action: "Confirm the received credit note is booked before reducing the payable.",
            status: "suggested",
            auto_writeback: false,
            source_authority: "ai_suggestion_unverified",
          }}
          now={now}
          testId="sri-recommendation-credit"
        />
      </div>
    </BoardPage>
  );
}

/** SRI-07 — Delivery / invoice discrepancy case. */
export function SriDiscrepancyCaseBoard({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const now = useNow();
  const estimate = acceptedDeliveryEstimate({
    line_id: SYNTHETIC_DELIVERY.case_id,
    purchase_order_id: SYNTHETIC_DELIVERY.purchase_order,
    currency: SYNTHETIC_DELIVERY.currency,
    accepted_quantity: SYNTHETIC_DELIVERY.accepted_quantity,
    ordered_quantity: SYNTHETIC_DELIVERY.ordered_quantity,
    invoiced_quantity: "0",
    unit_price: SYNTHETIC_DELIVERY.unit_price,
  });

  return (
    <BoardPage
      title="Delivery / invoice discrepancy"
      subtitle="Determine what is missing and link the correct existing document or task."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/delivery">Back</BoardLinkAction>
          <BoardSecondaryAction disabled title="Needs the delivery contract">
            Review accrual suggestion
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the evidence-link contract">
            Mark awaiting supplier
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Needs the evidence-link contract">
            Link matching invoice
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: "/dashboard/ap/reconciliation/delivery" }}
    >
      <SriDependencyNotice board="SRI-07" />
      {detail.isLoading ? <LoadingState title="Reading the discrepancy case" /> : null}

      <div className="sri-panels">
        <SriPanel title="PO and goods receipt" testId="sri-delivery-evidence">
          <SriFacts
            facts={[
              { label: "Purchase order", value: `${SYNTHETIC_DELIVERY.purchase_order} · ${SYNTHETIC_DELIVERY.supplier}` },
              { label: "Received / invoiced quantities", value: `${SYNTHETIC_DELIVERY.accepted_quantity} accepted of ${SYNTHETIC_DELIVERY.ordered_quantity} ordered · nothing invoiced` },
              { label: "Uninvoiced value", value: estimate.estimate ? `${SYNTHETIC_DELIVERY.currency} ${estimate.estimate} (estimate)` : "Not established", figure: true },
              { label: "Existing accrual", value: existingAccrualState(null) },
              { label: "Suggested next step", value: "Obtain the supplier's final invoice and link it here." },
            ]}
          />
          <SriSynthetic what="goods receipt evidence" />
        </SriPanel>

        <SriRecommendationPanel
          candidate={{
            recommendation_id: "REC-SYN-DELIVERY",
            case_id: caseId || SYNTHETIC_DELIVERY.case_id,
            discrepancy: "Accepted delivery is on record with no linked final bill.",
            why_it_matters: "The accepted delivery value is not represented by a bill, so the period may understate the liability.",
            impact: estimate.estimate
              ? { amount: estimate.estimate, currency: SYNTHETIC_DELIVERY.currency, state: "estimated_not_accrual" }
              : null,
            citations: [
              { source_kind: "purchase_order", source_id: SYNTHETIC_DELIVERY.purchase_order, content_sha256: "e1".repeat(32) },
              { source_kind: "goods_receipt", source_id: SYNTHETIC_DELIVERY.case_id, content_sha256: "e2".repeat(32) },
            ],
            evidence_version: "f".repeat(64),
            evidence_observed_at: detail.data?.observed_at ?? null,
            confidence: "medium",
            recommended_action: "Ask the supplier for the final invoice, then link it to this receipt.",
            status: "suggested",
            auto_writeback: false,
            source_authority: "ai_suggestion_unverified",
          }}
          now={now}
          testId="sri-recommendation-delivery"
        />
      </div>
    </BoardPage>
  );
}

/** SRI-09 — Statement comparison case. */
export function SriComparisonCaseBoard({ caseId }: { caseId: string }) {
  const now = useNow();
  const rows = useMemo(() => compareStatementLines(SYNTHETIC_STATEMENT.lines, SYNTHETIC_STATEMENT.ledger), []);
  const tally = tallyComparisons(rows);
  const [selected, setSelected] = useState(rows[0]?.reference ?? "");
  const active = rows.find((row) => row.reference === selected) ?? rows[0] ?? null;

  return (
    <BoardPage
      title="Statement comparison"
      subtitle="Compare individual source lines, explain the actual gaps and never duplicate an amount into an invented column."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/statements">Back</BoardLinkAction>
          <BoardSecondaryAction disabled title="Needs the statement-resolution contract">
            Mark discrepancy
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Needs the statement-resolution contract">
            Inspect related record
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Needs the statement-resolution contract — a match is not a posting">
            Confirm match
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: "/dashboard/ap/reconciliation/statements" }}
    >
      <SriDependencyNotice board="SRI-09" />

      <BoardCardGrid>
        <BoardSummaryCard icon="chart" tone="blue" title="Lines compared" value={String(tally.total)} figure />
        <BoardSummaryCard icon="recon" tone="amber" title="Need review" value={String(tally.needing_review)} figure />
      </BoardCardGrid>

      <div className="sp-table-wrap v3-table-wrap sri-board">
        <table className="v3-table">
          <thead>
            <tr>
              <th scope="col">Statement row</th>
              <th scope="col">Internal ledger row</th>
              <th scope="col">Difference</th>
              <th scope="col">Resolution category</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.reference}
                aria-selected={row.reference === selected}
                onClick={() => setSelected(row.reference)}
              >
                <td>
                  {row.statement_line
                    ? `${row.reference} · ${row.statement_line.currency ?? "currency not stated"} ${row.statement_line.amount ?? "amount not returned"}`
                    : "Not on the statement"}
                </td>
                <td>
                  {row.ledger_line
                    ? `${row.reference} · ${row.ledger_line.currency ?? "currency not stated"} ${row.ledger_line.amount ?? "amount not returned"}`
                    : "No ledger row"}
                </td>
                <td>{row.difference === null ? "Not stated" : `${row.currency ?? ""} ${row.difference}`.trim()}</td>
                <td>
                  <StatusBadge tone={row.category === "matched" ? "success" : row.category === "unavailable" ? "error" : "warning"}>
                    {comparisonLabel(row.category)}
                  </StatusBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SriSynthetic what="statement comparison" />

      {active ? (
        <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
          <SriPanel title="Supplier statement" testId="sri-statement-panel">
            <SriFacts
              facts={[
                { label: "Statement", value: SYNTHETIC_STATEMENT.statement_id },
                { label: "Period", value: SYNTHETIC_STATEMENT.period },
                { label: "Currency", value: SYNTHETIC_STATEMENT.currency },
                { label: "Row", value: active.reference },
                { label: "Amount", value: active.statement_line ? `${SYNTHETIC_STATEMENT.currency} ${active.statement_line.amount ?? "not returned"}` : "Not on the statement", figure: true },
              ]}
            />
          </SriPanel>
          <SriRecommendationPanel
            candidate={{
              recommendation_id: "REC-SYN-STATEMENT",
              case_id: caseId || SYNTHETIC_STATEMENT.statement_id,
              discrepancy: active.reason ?? "The statement row and the ledger row agree.",
              why_it_matters:
                active.category === "matched"
                  ? "A matched row still needs a reviewer to accept it; the match is arithmetic, not a decision."
                  : "An unexplained difference is the point of the comparison.",
              impact:
                active.difference !== null
                  ? { amount: active.difference, currency: active.currency ?? SYNTHETIC_STATEMENT.currency, state: "unavailable" }
                  : null,
              citations: [
                { source_kind: "supplier_statement", source_id: SYNTHETIC_STATEMENT.statement_id, content_sha256: "a1".repeat(32) },
                { source_kind: "invoice", source_id: active.reference, content_sha256: "a2".repeat(32) },
              ],
              evidence_version: "9".repeat(64),
              evidence_observed_at: null,
              confidence: "low",
              recommended_action:
                active.category === "matched"
                  ? "Confirm the match."
                  : "Inspect the related record before marking the discrepancy.",
              status: "suggested",
              auto_writeback: false,
              source_authority: "ai_suggestion_unverified",
            }}
            now={now}
            testId="sri-recommendation-statement"
          />
        </div>
      ) : null}
    </BoardPage>
  );
}

/** SRI-11 — Import reconciliation evidence. */
export function SriImportBoard() {
  return (
    <BoardPage
      title="Import reconciliation evidence"
      subtitle="Reuse document intake by type. A pro forma or a statement never dispatches the final-bill workflow."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/upload">Cancel</BoardLinkAction>
          <BoardPrimaryAction disabled title="No typed import route exists yet">
            Import for review
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Cancel", href: "/dashboard/upload" }}
    >
      <SriDependencyNotice board="SRI-11" />

      <div className="sri-panels">
        <SriPanel title="Source" testId="sri-import-form">
          <BoardFormGrid>
            <SelectField
              label="Source"
              name="source"
              value=""
              options={[
                { value: "", label: "Choose where the evidence came from" },
                { value: "supplier", label: "Supplier" },
                { value: "quickbooks", label: "QuickBooks (read-only)" },
              ]}
              onChange={() => undefined}
            />
            <SelectField
              label="Evidence type"
              name="evidence-type"
              value=""
              options={[
                { value: "", label: "Choose a type" },
                { value: "pro_forma", label: "Pro forma / deposit request" },
                { value: "credit", label: "Credit note" },
                { value: "refund", label: "Refund evidence" },
                { value: "statement", label: "Supplier statement" },
                { value: "receipt", label: "Goods receipt" },
              ]}
              onChange={() => undefined}
            />
            <TextField label="Supplier / PO" name="supplier" value="" onChange={() => undefined} placeholder="Supplier or purchase order" />
            <TextField label="File / transaction reference" name="reference" value="" onChange={() => undefined} placeholder="Reference or file name" />
          </BoardFormGrid>
          <SriNote tone="warning">
            <strong>No typed reconciliation import route exists yet.</strong> Nothing can be imported from this screen,
            and an ambiguous evidence type stays unclassified rather than being guessed.
          </SriNote>
        </SriPanel>
      </div>
    </BoardPage>
  );
}

