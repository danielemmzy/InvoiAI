"use client";

import { useEffect, useMemo, useState } from "react";

import { LoadingState, SelectField, StatusBadge, UnavailableDataState } from "@/components/v3";
import {
  BoardActionBar,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "@/components/supplier-procurement/BoardKit";
import { useReconciliationCaseDetailQuery } from "@/hooks/useReconciliationRead";
import { caseIdOf } from "@/lib/reconciliationRead";
import { advancePosition } from "@/lib/sriAdvanceAllocation";
import { compareStatementLines, comparisonLabel } from "@/lib/sriStatementCompare";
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
import { SriDependencyNotice, SriNote, SriPanel, SriRecommendationPanel, SriSynthetic } from "./SriBoards";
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

const CURRENCY_SYMBOL: Record<string, string> = { GBP: "£", USD: "$", EUR: "€" };

function groupedExact(amount: string): string {
  const negative = amount.startsWith("-");
  const unsigned = negative ? amount.slice(1) : amount;
  const [whole, fraction] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimal = fraction !== undefined && !/^0+$/.test(fraction) ? `.${fraction}` : "";
  return `${negative ? "-" : ""}${grouped}${decimal}`;
}

function moneyCode(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") return "Not stated";
  const code = (currency ?? "").trim().toUpperCase();
  return code ? `${code} ${groupedExact(amount)}` : groupedExact(amount);
}

function moneySymbol(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") return "Not stated";
  const code = (currency ?? "").trim().toUpperCase();
  const symbol = CURRENCY_SYMBOL[code] ?? (code ? `${code} ` : "");
  return `${symbol}${groupedExact(amount)}`;
}

function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return now;
}

/** The source document thumbnail drawn in the left evidence card. */
function SourceDocumentBox() {
  return (
    <div
      aria-hidden="true"
      style={{
        border: "1px solid var(--v3-border)",
        borderRadius: "var(--v3-radius)",
        background: "var(--v3-bg-page)",
        padding: "var(--v3-space-4)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--v3-space-2)",
      }}
    >
      <span
        style={{
          color: "var(--v3-primary)",
          fontSize: "var(--v3-fs-small)",
          fontWeight: 700,
          letterSpacing: "0.04em",
        }}
      >
        SOURCE DOCUMENT
      </span>
      {[90, 70, 60].map((width) => (
        <span
          key={width}
          style={{
            display: "block",
            height: 6,
            width: `${width}%`,
            borderRadius: 999,
            background: "var(--v3-border)",
          }}
        />
      ))}
    </div>
  );
}

function FieldStack({ children }: { children: React.ReactNode }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: "var(--v3-space-3)" }}>{children}</div>;
}

function PanelStack({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--v3-space-3)" }}>
      {children}
    </div>
  );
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
  const availabilityNote = position.remaining
    ? "Unapplied advance only after confirmed ledger evidence"
    : "Not established";

  return (
    <BoardPage
      title="Review deposit request / record advance"
      subtitle="Review the source evidence and confirm the details."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/advances">Back</BoardLinkAction>
          <BoardLinkAction disabled>Mark awaiting evidence</BoardLinkAction>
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
        <PanelStack>
          <SriPanel
            title="Request evidence"
            note={`PF-021 • ${SYNTHETIC_ADVANCE.purchase_order} gross ${moneySymbol(SYNTHETIC_ADVANCE.purchase_order_value, currency)} • terms 30%`}
            testId="sri-request-evidence"
          >
            <SourceDocumentBox />
            <SriSynthetic what="deposit request evidence" />
          </SriPanel>
          <SriPanel title="Recorded payment status" note="Not yet recorded / payment record identified">
            {null}
          </SriPanel>
          <SriPanel title="Availability" note={availabilityNote}>
            {null}
          </SriPanel>
        </PanelStack>

        <FieldStack>
          <SelectField
            label="Source type"
            name="source-type"
            value="pro_forma"
            options={[{ value: "pro_forma", label: "Pro forma / deposit request" }]}
            onChange={() => undefined}
            disabled
          />
          <SelectField
            label="Supplier"
            name="supplier"
            value="atlas"
            options={[{ value: "atlas", label: entry?.supplier_name ?? SYNTHETIC_ADVANCE.supplier }]}
            onChange={() => undefined}
            disabled
          />
          <BoardField label="Purchase order">
            <input className="v3-input" value={SYNTHETIC_ADVANCE.purchase_order} readOnly />
          </BoardField>
          <BoardField label="Requested deposit">
            <input className="v3-input" value={moneyCode(SYNTHETIC_ADVANCE.requested_deposit, currency)} readOnly />
          </BoardField>
          <BoardField label="Recorded transaction">
            <input className="v3-input" value="Select available QuickBooks record if present" readOnly />
          </BoardField>
          <BoardField label="Accounting mapping">
            <input className="v3-input" value="AP credit / prepaid asset / unknown" readOnly />
          </BoardField>
        </FieldStack>
      </div>
    </BoardPage>
  );
}

/** SRI-03 — Advance allocation case. */
export function SriAdvanceCaseBoard({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const now = useNow();
  const entry = detail.data?.case ?? null;
  // Every recorded application is counted once against the advance (the same
  // rule the library enforces): the two partial invoices consume GBP 5,500 of
  // the GBP 6,000 advance and GBP 500 remains unapplied. The first agreed
  // application (GBP 3,000) fixes the GBP 12,000 final invoice's proposed
  // payable of GBP 9,000.
  const applications = useMemo(() => SYNTHETIC_ADVANCE.applications, []);
  const position = useMemo(
    () =>
      advancePosition({
        advance_id: SYNTHETIC_ADVANCE.case_id,
        currency: SYNTHETIC_ADVANCE.currency,
        recorded_amount: SYNTHETIC_ADVANCE.recorded_advance,
        state: "recorded_not_confirmed_available",
        applications,
      }),
    [applications],
  );
  const invoice =
    SYNTHETIC_ADVANCE.invoices.find((row) => row.invoice_id === "INV-1001") ??
    SYNTHETIC_ADVANCE.invoices[0];
  const agreed = position.counted[0]?.amount ?? null;
  const proposedPayable =
    agreed !== null ? subtractExact(invoice.amount, agreed) : null;

  return (
    <BoardPage
      title="Advance allocation case"
      subtitle="Review the source evidence and confirm the details."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/advances">Back</BoardLinkAction>
          <BoardLinkAction disabled>Mark needs evidence</BoardLinkAction>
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
        <PanelStack>
          <SriPanel
            title="Evidence"
            note={`${SYNTHETIC_ADVANCE.purchase_order} ${moneySymbol(SYNTHETIC_ADVANCE.purchase_order_value, SYNTHETIC_ADVANCE.currency)} • PF-021 • recorded transaction • invoice`}
            testId="sri-advance-evidence"
          >
            <SourceDocumentBox />
            <SriSynthetic what="advance evidence" />
          </SriPanel>
          <SriPanel
            title="AI explanation"
            note="Exact PO/reference evidence; ambiguity highlighted; no unsupported claims"
          >
            {null}
          </SriPanel>
          <SriPanel
            title="Allocation result"
            note={
              agreed && proposedPayable
                ? `${groupedExact(invoice.amount)} − ${groupedExact(agreed)} = ${groupedExact(proposedPayable)}; reconcile only after review`
                : "Reconcile only after review"
            }
          >
            <span className="sri-panel-note" data-testid="sri-allocation-result">
              {position.remaining
                ? `${SYNTHETIC_ADVANCE.currency} ${position.applied ?? "0"} applied; ${SYNTHETIC_ADVANCE.currency} ${position.remaining} remaining after the agreed application.`
                : "Remaining advance not established."}
            </span>
          </SriPanel>
        </PanelStack>

        <FieldStack>
          <BoardField label="Advance source">
            <input
              className="v3-input"
              value={`QBO transaction ADV-001 • ${moneyCode(SYNTHETIC_ADVANCE.recorded_advance, SYNTHETIC_ADVANCE.currency)}`}
              readOnly
            />
          </BoardField>
          <BoardField label="Final invoice">
            <input
              className="v3-input"
              value={`${invoice.invoice_id} gross ${moneyCode(invoice.amount, SYNTHETIC_ADVANCE.currency)}`}
              readOnly
            />
          </BoardField>
          <BoardField label="Agreed application">
            <input
              className="v3-input"
              value={agreed ? moneyCode(agreed, SYNTHETIC_ADVANCE.currency) : "Not proposed"}
              readOnly
            />
          </BoardField>
          <BoardField label="Proposed payable">
            <input
              className="v3-input"
              value={proposedPayable ? moneyCode(proposedPayable, SYNTHETIC_ADVANCE.currency) : "Not established"}
              readOnly
            />
          </BoardField>
          <BoardField label="Remaining advance">
            <input
              className="v3-input"
              value={position.remaining ? moneyCode(position.remaining, SYNTHETIC_ADVANCE.currency) : "Not established"}
              readOnly
            />
          </BoardField>
        </FieldStack>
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
    <div data-testid={testId}>
      <BoardFormGrid>
        <SelectField
          label="Supplier"
          name="supplier"
          value="meridian"
          options={[{ value: "meridian", label: "Meridian" }]}
          onChange={() => undefined}
          disabled
        />
        <BoardField label="Source bill">
          <input className="v3-input" value={SYNTHETIC_CLAIM.source_bill} readOnly />
        </BoardField>
        <SelectField
          label="Claim type"
          name="claim-type"
          value="expected_credit"
          options={[{ value: "expected_credit", label: "Expected credit" }]}
          onChange={() => undefined}
          disabled
        />
        <BoardField label="Amount">
          <input className="v3-input" value={SYNTHETIC_CLAIM.claimed_amount} readOnly />
        </BoardField>
        <BoardField label="Currency">
          <input className="v3-input" value={SYNTHETIC_CLAIM.currency} readOnly />
        </BoardField>
        <BoardField label="Reason">
          <input className="v3-input" value="Damaged goods" readOnly />
        </BoardField>
        <BoardField label="Return reference">
          <input className="v3-input" value={SYNTHETIC_CLAIM.return_reference} readOnly />
        </BoardField>
        <BoardField label="Expected response date">
          <input className="v3-input" value="30 Dec" readOnly />
        </BoardField>
        <BoardField label="Evidence">
          <input className="v3-input" value="Return note / supplier email" readOnly />
        </BoardField>
      </BoardFormGrid>
      <div style={{ marginTop: "var(--v3-space-4)" }}>
        <SriSynthetic what="supplier claim form" />
      </div>
      <div style={{ marginTop: "var(--v3-space-3)" }}>
        <SriNote>
          A missing amount stays unknown — it is never recorded as zero. Creating this claim needs the tracking
          contract, so the action below is closed.
        </SriNote>
      </div>
    </div>
  );
}

/** SRI-05A — Record a supplier claim. */
export function SriClaimFormBoard() {
  return (
    <BoardPage
      title="Record a supplier claim"
      subtitle="Complete the details, then review your changes."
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
      title="Expected credit / refund case"
      subtitle="Review the record, related evidence and available actions."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/credits">Back</BoardLinkAction>
          <BoardLinkAction disabled>Record refund reference</BoardLinkAction>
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

      <BoardFormGrid>
        <BoardField label="Claim">
          <input
            className="v3-input"
            value={`${claim.return_reference} • ${moneyCode(claim.claimed_amount, claim.currency)} expected`}
            readOnly
          />
        </BoardField>
        <SelectField
          label="Supplier response"
          name="supplier-response"
          value="promised"
          options={[{ value: "promised", label: "Promised credit by 30 Dec" }]}
          onChange={() => undefined}
          disabled
        />
        <BoardField label="Actual note / refund">
          <input className="v3-input" value="Not received" readOnly />
        </BoardField>
      </BoardFormGrid>

      <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
        <PanelStack>
          <SriPanel
            title="Evidence trail"
            note="Return accepted → promise → credit note → booked → applied"
            testId="sri-claim-evidence"
          >
            <SriSynthetic what="expected credit case" />
          </SriPanel>
          <SriPanel
            title="Open amount"
            note="Expected £800, confirmed £0 only if established"
            testId="sri-open-amount"
          >
            <span className="sri-panel-note">
              {openAmount ? `${claim.currency} ${groupedExact(openAmount)} open over the stated figures.` : "Open amount not established."}
            </span>
          </SriPanel>
        </PanelStack>
        <div>
          <p className="sri-panel-note" style={{ marginBottom: "var(--v3-space-2)" }}>
            Match received note to claim; show conflicting amounts
          </p>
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
      </div>

      <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
        <SriPanel title="Refund reference" testId="sri-refund-reference">
          <SriSynthetic what="refund evidence" />
          <span className="sri-panel-note">
            {SYNTHETIC_REFUND.claim_id} · {moneyCode(SYNTHETIC_REFUND.claimed_amount, SYNTHETIC_REFUND.currency)} requested · cash
            received not established
          </span>
        </SriPanel>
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
  const accrual = existingAccrualState(null);
  const accrualLabel = accrual.charAt(0).toUpperCase() + accrual.slice(1);

  return (
    <BoardPage
      title="Delivery / invoice discrepancy case"
      subtitle="Review the source evidence and confirm the details."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/delivery">Back</BoardLinkAction>
          <BoardLinkAction disabled>Review accrual suggestion</BoardLinkAction>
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
        <PanelStack>
          <SriPanel
            title="PO and GRN"
            note={`${SYNTHETIC_DELIVERY.case_id} ${SYNTHETIC_DELIVERY.accepted_quantity} accepted; unit price ${moneySymbol(SYNTHETIC_DELIVERY.unit_price, SYNTHETIC_DELIVERY.currency)}`}
            testId="sri-delivery-evidence"
          >
            <SriSynthetic what="goods receipt evidence" />
          </SriPanel>
          <SriPanel
            title="AI evidence"
            note="No linked final bill found in available records; completeness caveat"
          >
            {null}
          </SriPanel>
          <SriPanel
            title="Resolution"
            note="Link existing bill or track missing invoice; no invented record"
          >
            {null}
          </SriPanel>
        </PanelStack>

        <FieldStack>
          <BoardField label="Purchase order">
            <input
              className="v3-input"
              value={`${SYNTHETIC_DELIVERY.purchase_order} • ${SYNTHETIC_DELIVERY.supplier.replace(/ Industrial$/, "")}`}
              readOnly
            />
          </BoardField>
          <BoardField label="Received / invoiced quantities">
            <input className="v3-input" value={`${SYNTHETIC_DELIVERY.accepted_quantity} accepted / 0 matched`} readOnly />
          </BoardField>
          <BoardField label="Uninvoiced value">
            <input
              className="v3-input"
              value={estimate.estimate ? `${moneyCode(estimate.estimate, SYNTHETIC_DELIVERY.currency)} estimated` : "Not established"}
              readOnly
            />
          </BoardField>
          <BoardField label="Existing accrual">
            <input className="v3-input" value={accrualLabel} readOnly />
          </BoardField>
          <BoardField label="Suggested next step">
            <input className="v3-input" value="Request missing invoice / verify delivery" readOnly />
          </BoardField>
        </FieldStack>
      </div>

      <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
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
  const [selected, setSelected] = useState(rows[0]?.reference ?? "");
  const active = rows.find((row) => row.reference === selected) ?? rows[0] ?? null;
  const statementValue = active?.statement_line
    ? `${active.reference} ${moneyCode(active.statement_line.amount, active.statement_line.currency ?? SYNTHETIC_STATEMENT.currency)}`
    : "Not on the statement";
  const ledgerValue = active?.ledger_line
    ? `${active.reference} ${moneyCode(active.ledger_line.amount, active.ledger_line.currency ?? SYNTHETIC_STATEMENT.currency)} if returned`
    : "Not returned";
  const differenceValue =
    active && active.difference !== null ? `${groupedExact(active.difference)} / unavailable` : "unavailable";

  return (
    <BoardPage
      title="Statement comparison case"
      subtitle="Review the source evidence and confirm the details."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/statements">Back</BoardLinkAction>
          <BoardLinkAction disabled>Mark discrepancy</BoardLinkAction>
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

      <div className="sri-panels">
        <PanelStack>
          <SriPanel title="Supplier statement" note="PDF original line and date">
            {null}
          </SriPanel>
          <SriPanel title="Accounting records" note="Independent actual data or Not returned">
            {null}
          </SriPanel>
          <SriPanel
            title="AI proposed match"
            note="Reference and amount evidence; confidence qualified"
          >
            {null}
          </SriPanel>
        </PanelStack>

        <FieldStack>
          <BoardField label="Statement row">
            <input className="v3-input" value={statementValue} readOnly />
          </BoardField>
          <BoardField label="Internal ledger row">
            <input className="v3-input" value={ledgerValue} readOnly />
          </BoardField>
          <BoardField label="Difference">
            <input className="v3-input" value={differenceValue} readOnly />
          </BoardField>
          <SelectField
            label="Resolution category"
            name="resolution-category"
            value=""
            options={[{ value: "", label: "Matched / missing bill / missing credit / mismatch" }]}
            onChange={() => undefined}
            disabled
          />
        </FieldStack>
      </div>

      <div style={{ marginTop: "var(--v3-space-4)" }}>
        <SriSynthetic what="statement comparison" />
      </div>

      {active ? (
        <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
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
          <SriPanel title="Supplier statement" testId="sri-statement-panel">
            <span className="sri-panel-note">
              {SYNTHETIC_STATEMENT.statement_id} · {SYNTHETIC_STATEMENT.period} · {SYNTHETIC_STATEMENT.currency} · row{" "}
              {active.reference} ·{" "}
              {active.statement_line
                ? `${SYNTHETIC_STATEMENT.currency} ${active.statement_line.amount ?? "not returned"}`
                : "Not on the statement"}
            </span>
          </SriPanel>
        </div>
      ) : null}

      {active ? (
        <div className="sri-panels" style={{ marginTop: "var(--v3-space-4)" }}>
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
      subtitle="Complete the details, then review your changes."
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

      <div data-testid="sri-import-form">
        <BoardFormGrid>
          <BoardField label="Source">
            <input className="v3-input" value="QuickBooks read-only sync / document upload" readOnly />
          </BoardField>
          <SelectField
            label="Evidence type"
            name="evidence-type"
            value="mixed"
            options={[{ value: "mixed", label: "Pro forma / deposit request / credit / refund / statement / receipt" }]}
            onChange={() => undefined}
            disabled
          />
          <SelectField
            label="Supplier / PO"
            name="supplier"
            value="detect"
            options={[{ value: "detect", label: "Detect or select" }]}
            onChange={() => undefined}
            disabled
          />
          <BoardField label="File / transaction reference">
            <input className="v3-input" value="PF-021.pdf" readOnly />
          </BoardField>
        </BoardFormGrid>
        <div style={{ marginTop: "var(--v3-space-4)" }}>
          <SriSynthetic what="typed import evidence" />
        </div>
        <div style={{ marginTop: "var(--v3-space-3)" }}>
          <SriNote tone="warning">
            <strong>No typed reconciliation import route exists yet.</strong> Nothing can be imported from this screen,
            and an ambiguous evidence type stays unclassified rather than being guessed.
          </SriNote>
        </div>
      </div>
    </BoardPage>
  );
}
