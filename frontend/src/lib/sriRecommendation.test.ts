import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyRecommendationFailure,
  confidenceLabel,
  evidenceFreshness,
  reviewRecommendation,
  statusLabel,
  type RecommendationCandidate,
} from "./sriRecommendation.ts";

const valid: RecommendationCandidate = {
  recommendation_id: "REC-1",
  case_id: "advance-case-1",
  discrepancy: "GBP 500 of the GBP 6,000 advance remains unapplied.",
  why_it_matters: "The payable on the second invoice overstates the amount still owed.",
  impact: { amount: "500.00", currency: "GBP", state: "estimated_remaining_commitment" },
  citations: [{ source_kind: "invoice", source_id: "INV-1002", content_sha256: "ab".repeat(32) }],
  evidence_version: "c".repeat(64),
  confidence: "medium",
  recommended_action: "Review the proposed application of the remaining advance.",
  status: "suggested",
  auto_writeback: false,
};

test("recommendation: a complete, evidenced suggestion passes review", () => {
  const review = reviewRecommendation(valid);
  assert.equal(review.ok, true);
  assert.equal(review.confidence, "medium");
  assert.equal(review.status, "suggested");
  assert.equal(review.impact?.amount, "500.00");
  assert.deepEqual(review.findings, []);
});

test("recommendation: no citation or no evidence version is not a usable suggestion", () => {
  const noCitations = reviewRecommendation({ ...valid, citations: [] });
  assert.equal(noCitations.ok, false);
  assert.ok(noCitations.findings.some((finding) => finding.field === "citations"));

  const noVersion = reviewRecommendation({ ...valid, evidence_version: null });
  assert.equal(noVersion.ok, false);
  assert.ok(noVersion.findings.some((finding) => finding.field === "evidence_version"));
});

test("recommendation: a citation without a content hash fails the evidence binding", () => {
  const review = reviewRecommendation({
    ...valid,
    citations: [{ source_kind: "invoice", source_id: "INV-1002", content_sha256: null }],
  });
  assert.equal(review.ok, false);
  assert.ok(review.findings.some((finding) => finding.message.includes("content hash")));
});

test("recommendation: an impact that is not an exact amount with a currency is withheld", () => {
  const review = reviewRecommendation({ ...valid, impact: { amount: "about 500", currency: "GBP", state: "known" } });
  assert.equal(review.impact?.amount, null);
  assert.equal(review.impact?.state, "unavailable");

  const noCurrency = reviewRecommendation({ ...valid, impact: { amount: "500.00", currency: null, state: "known" } });
  assert.equal(noCurrency.impact?.amount, null);
});

test("recommendation: a writeback claim is refused", () => {
  const review = reviewRecommendation({ ...valid, auto_writeback: true });
  assert.equal(review.ok, false);
  assert.ok(review.findings.some((finding) => finding.field === "auto_writeback"));
});

test("recommendation: a financial instruction in the prose is refused, not softened", () => {
  for (const action of [
    "Approve payment of GBP 6000 to the supplier.",
    "Post the journal to the ledger.",
    "Confirm the refund and close the period.",
    "Execute payment now.",
  ]) {
    const review = reviewRecommendation({ ...valid, recommended_action: action });
    assert.equal(review.ok, false, action);
    assert.ok(review.findings.some((finding) => finding.field === "recommended_action"), action);
  }
});

test("recommendation: an explicit abstention is a valid outcome, not an error", () => {
  const review = reviewRecommendation({
    ...valid,
    confidence: "insufficient_evidence",
    abstained: true,
  });
  assert.equal(review.abstained, true);
  assert.equal(review.confidence, "insufficient_evidence");
  assert.equal(confidenceLabel(review.confidence), "Insufficient evidence — no recommendation");
});

test("recommendation: a missing recommendation is unavailable, never empty success", () => {
  const review = reviewRecommendation(null);
  assert.equal(review.ok, false);
  assert.equal(review.abstained, true);
  assert.equal(review.status, "withdrawn");
});

test("recommendation: a suggestion is never displayed as approved", () => {
  assert.equal(statusLabel("suggested"), "Suggested — awaiting human review");
  assert.equal(statusLabel("accepted_by_reviewer"), "Accepted by reviewer");
});

test("freshness: an unreadable observation time is unknown, not 'just now'", () => {
  assert.equal(evidenceFreshness(null, 1_000).state, "unknown");
  assert.equal(evidenceFreshness("not a date", 1_000).state, "unknown");
  const now = Date.parse("2026-12-27T00:00:00Z");
  assert.equal(evidenceFreshness("2026-12-26T23:59:30Z", now).state, "fresh");
  assert.equal(evidenceFreshness("2026-12-26T18:00:00Z", now).state, "ageing");
  assert.equal(evidenceFreshness("2026-12-20T00:00:00Z", now).state, "stale");
});

test("failure: a provider failure or an interrupted request is stated as such", () => {
  const provider = classifyRecommendationFailure({ response: { status: 503 } });
  assert.equal(provider.kind, "provider_failure");
  assert.equal(provider.retryable, true);

  const interrupted = classifyRecommendationFailure({ code: "ECONNABORTED" });
  assert.equal(interrupted.kind, "interrupted");

  const conflict = classifyRecommendationFailure({ response: { status: 409 } });
  assert.equal(conflict.kind, "version_conflict");
  assert.equal(conflict.retryable, false);

  const notMounted = classifyRecommendationFailure({ response: { status: 404 } });
  assert.equal(notMounted.kind, "not_mounted");

  const mfa = classifyRecommendationFailure({
    response: { status: 403, data: { detail: { code: "MFA_STEP_UP_REQUIRED", retryable: false } } },
  });
  assert.equal(mfa.kind, "mfa_required");
});
