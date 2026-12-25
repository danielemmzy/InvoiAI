/**
 * Attestation for the corrected scoped-totals backend.
 *
 * The reconciliation money buckets may only be shown for a supplier- or
 * purchase-order-scoped request when the deployment is demonstrably running the
 * backend that scopes case generation at the source. A compile-time constant that is
 * simply `true` would also switch on for an older backend and re-introduce the
 * organization-wide money in a scoped summary.
 *
 * The contract carries no capability field, so nothing here invents one: the
 * frontend is bound to the deployment's declared backend commit, and only the
 * approved candidate enables scoped amounts. Anything else fails closed.
 */

/** Backend commits that publish the scoped-totals correction (contract SCOPED_TOTALS.md). */
export const APPROVED_SCOPED_TOTALS_BACKENDS: readonly string[] = [
  "5fa15d7af616c1281e38da48bed68820cf98b881",
];

export type ScopedTotalsCapability =
  | { enabled: true; backend: string }
  | { enabled: false; reason: "no_attestation" | "unverified_backend" };

/** Normalises a declared commit: trimmed, lower case. An empty value is no attestation. */
export function normaliseBackendCommit(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

export function resolveScopedTotalsCapability(backendCommit: unknown): ScopedTotalsCapability {
  const commit = normaliseBackendCommit(backendCommit);
  if (commit === null) return { enabled: false, reason: "no_attestation" };
  const approved = APPROVED_SCOPED_TOTALS_BACKENDS.some((sha) => sha.toLowerCase() === commit);
  if (!approved) return { enabled: false, reason: "unverified_backend" };
  return { enabled: true, backend: commit };
}

/**
 * The deployment's declared backend commit. `NEXT_PUBLIC_*` is inlined at build time,
 * so the value is fixed by the deployment rather than settable by a client request.
 */
export function deploymentBackendCommit(): string | null {
  return normaliseBackendCommit(process.env.NEXT_PUBLIC_BACKEND_COMMIT);
}

/** True only when this deployment is attested against the approved backend. */
export function scopedTotalsAuthoritative(): boolean {
  return resolveScopedTotalsCapability(deploymentBackendCommit()).enabled;
}
