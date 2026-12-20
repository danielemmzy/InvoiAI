/**
 * Batch hand-off outcome rules.
 *
 * The AP hand-off (`POST /ap/documents/{id}/prepare`) is a consequential mutation, so the batch
 * console must be able to tell three situations apart before it offers any retry:
 *
 * - `confirmed` — the endpoint accepted the document; it must never be replayed.
 * - `refused`   — the endpoint answered with a client error, so nothing was applied and a retry is
 *                 safe.
 * - `uncertain` — no response arrived (timeout, network, abort) or the server errored after possibly
 *                 applying the request. Retrying could double-submit, so it is blocked until an
 *                 authoritative readback resolves it.
 */

export type HandoffOutcome = "confirmed" | "refused" | "uncertain";

/** Classifies a failed `prepare` call. Anything without a definitive 4xx answer is uncertain. */
export function classifyHandoffError(error: unknown): Exclude<HandoffOutcome, "confirmed"> {
  const status = (error as { response?: { status?: number } } | null | undefined)?.response?.status;
  if (typeof status === "number" && status >= 400 && status < 500) return "refused";
  return "uncertain";
}

/**
 * Documents that may still be handed off: ready ones that are neither already confirmed nor in an
 * uncertain state. A refused document stays in the queue because the server rejected it outright.
 */
export function handoffQueue(
  readyIds: readonly string[],
  outcomes: Readonly<Record<string, HandoffOutcome>>,
): string[] {
  return readyIds.filter((id) => {
    const outcome = outcomes[id];
    return outcome === undefined || outcome === "refused";
  });
}

/** Documents whose last attempt has no authoritative answer yet. */
export function uncertainIds(
  readyIds: readonly string[],
  outcomes: Readonly<Record<string, HandoffOutcome>>,
): string[] {
  return readyIds.filter((id) => outcomes[id] === "uncertain");
}

/** Retry must target a genuinely failed document, never whichever document happens to be focused. */
export function retryTargetId<Row extends { id: string; state: string }>(
  rows: readonly Row[],
  focusedId: string | undefined,
): string | null {
  const focused = rows.find((row) => row.id === focusedId);
  if (focused && focused.state === "failed") return focused.id;
  return rows.find((row) => row.state === "failed")?.id ?? null;
}

/** Honest one-line summary of a hand-off run; never reports an uncertain result as success. */
export function handoffSummary(counts: { confirmed: number; refused: number; uncertain: number }): {
  success: string | null;
  problem: string | null;
} {
  const plural = (n: number) => `${n} document${n === 1 ? "" : "s"}`;
  const success = counts.confirmed ? `${plural(counts.confirmed)} handed to AP matching.` : null;
  const parts: string[] = [];
  if (counts.refused) parts.push(`${plural(counts.refused)} refused by the AP endpoint`);
  if (counts.uncertain) parts.push(`${plural(counts.uncertain)} unconfirmed — check the document before retrying`);
  return { success, problem: parts.length ? `${parts.join("; ")}.` : null };
}
