"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";

import { StatusBadge } from "@/components/v3";
import { dependencyNotice, dependencyFor, type BoardDependency } from "@/lib/sriDependency";
import { SYNTHETIC_LABEL } from "@/lib/sriFixtures";
import {
  evidenceFreshness,
  confidenceLabel,
  reviewRecommendation,
  statusLabel,
  type RecommendationCandidate,
} from "@/lib/sriRecommendation";
import "./sri-boards.css";

/**
 * Shared reconciliation board surfaces.
 *
 * These are compositions over the canonical `@/components/v3` primitives and the
 * procurement board kit — no new button, card, badge or field. Everything here
 * exists to make one thing unambiguous: what the service returned, what it did
 * not return, and what a screen is not allowed to invent.
 */

/** The explicit dependency state: this board's capability is not mounted yet. */
export function SriDependencyNotice({ board }: { board: string }) {
  const notice = dependencyNotice(board);
  const entry = dependencyFor(board);
  if (!notice || !entry) return null;
  return (
    <div className="sri-notice" role="note" aria-label={`Dependency for ${board}`}>
      <AlertTriangle size={16} aria-hidden="true" />
      <span>
        <strong>
          {board} · {entry.title} — contract not yet available
        </strong>
        {notice}
      </span>
    </div>
  );
}

/** The synthetic marker drawn beside any invented value. */
export function SriSynthetic({ what }: { what?: string }) {
  return (
    <span className="sri-synthetic" data-testid="sri-synthetic">
      {what ? `${SYNTHETIC_LABEL} · ${what}` : SYNTHETIC_LABEL}
    </span>
  );
}

/** A plain informational note in the board's own voice. */
export function SriNote({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warning" | "error" }) {
  const modifier = tone === "neutral" ? " sri-notice--neutral" : tone === "error" ? " sri-notice--error" : "";
  return (
    <div className={`sri-notice${modifier}`} role="note">
      <Info size={16} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** Definition list of exact figures (the right column of the detail boards). */
export function SriFacts({ facts }: { facts: { label: string; value: ReactNode; figure?: boolean }[] }) {
  return (
    <dl className="sri-facts">
      {facts.map((fact) => (
        <div className="sri-fact" key={fact.label}>
          <dt>{fact.label}</dt>
          <dd className={fact.figure ? "sri-figure" : undefined}>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One bordered panel on a detail board. */
export function SriPanel({
  title,
  note,
  children,
  testId,
}: {
  title: string;
  note?: string | null;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="sri-panel" data-testid={testId}>
      <h2>{title}</h2>
      {note ? <p className="sri-panel-note">{note}</p> : null}
      {children}
    </section>
  );
}

/**
 * The evidence-backed AI recommendation panel used by all four reconciliation
 * families.
 *
 * Every required element the contract asks for is drawn, and anything missing is
 * named rather than filled in: a recommendation with no citation, no evidence
 * version or a financial instruction is shown as refused, not as a suggestion.
 */
export function SriRecommendationPanel({
  candidate,
  now,
  testId = "sri-recommendation",
}: {
  candidate: RecommendationCandidate | null;
  now: number | null;
  testId?: string;
}) {
  const review = reviewRecommendation(candidate);
  const freshness = evidenceFreshness(candidate?.evidence_observed_at ?? null, now);
  const impact = review.impact;
  const impactText =
    impact?.amount && impact?.currency ? `${impact.currency} ${impact.amount}` : "Not established";

  return (
    <section className="sri-panel" data-testid={testId}>
      <h2>AI recommendation</h2>
      <p className="sri-panel-note">
        An explanation with citations. It never approves a payment, posts a journal or writes anything back.
      </p>

      {!candidate ? (
        <SriNote tone="error">No recommendation is available for this case.</SriNote>
      ) : (
        <>
          <div className="sri-confidence">
            <StatusBadge tone={review.abstained ? "neutral" : review.ok ? "info" : "error"}>
              {confidenceLabel(review.confidence)}
            </StatusBadge>
            <StatusBadge tone={review.status === "suggested" ? "neutral" : "info"}>{statusLabel(review.status)}</StatusBadge>
          </div>

          <dl className="sri-facts">
            <div className="sri-fact">
              <dt>Detected discrepancy</dt>
              <dd>{candidate.discrepancy ?? "Not stated"}</dd>
            </div>
            <div className="sri-fact">
              <dt>Why it matters</dt>
              <dd>{candidate.why_it_matters ?? "Not stated"}</dd>
            </div>
            <div className="sri-fact">
              <dt>Financial impact</dt>
              <dd className="sri-figure">
                {impactText}
                <span className="sri-panel-note"> · {impact?.state ?? "unavailable"}</span>
              </dd>
            </div>
            <div className="sri-fact">
              <dt>Evidence version</dt>
              <dd>
                <code>{candidate.evidence_version ?? "not returned"}</code> · {freshness.label}
              </dd>
            </div>
            <div className="sri-fact">
              <dt>Recommended action</dt>
              <dd>{candidate.recommended_action ?? "Not stated"}</dd>
            </div>
          </dl>

          <ul className="sri-evidence" aria-label="Supporting evidence">
            {(candidate.citations ?? []).length === 0 ? (
              <li>No supporting evidence is cited.</li>
            ) : (
              (candidate.citations ?? []).map((citation) => (
                <li key={`${citation.source_kind}:${citation.source_id}`}>
                  <strong>
                    {citation.source_kind} · {citation.source_id}
                  </strong>
                  <code>{citation.content_sha256 ?? "no content hash"}</code>
                </li>
              ))
            )}
          </ul>

          {!review.ok ? (
            <div className="sri-notice sri-notice--error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                <strong>This recommendation is not usable as a suggestion</strong>
                {review.findings.map((finding) => finding.message).join(" ")}
              </span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * The dependency register as a readable table. Batch 2 exposes it on the
 * reconciliation overview so the outstanding contracts, their owners and the
 * boards they affect are visible in the product, not only in a document.
 */
export function SriDependencyRegister({ entries }: { entries: BoardDependency[] }) {
  return (
    <div className="sp-table-wrap v3-table-wrap sri-board">
      <table className="v3-table">
        <thead>
          <tr>
            <th scope="col">Board</th>
            <th scope="col">Contract needed</th>
            <th scope="col">Owner</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.board}>
              <td>
                {entry.board} · {entry.title}
              </td>
              <td>
                <code>{entry.contract}</code>
              </td>
              <td>{entry.owner}</td>
              <td>
                {entry.status === "mounted" ? (
                  <StatusBadge tone="success">Mounted</StatusBadge>
                ) : entry.status === "frozen_not_mounted" ? (
                  <StatusBadge tone="warning">Frozen — not mounted</StatusBadge>
                ) : (
                  <StatusBadge tone="error">No contract yet</StatusBadge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
