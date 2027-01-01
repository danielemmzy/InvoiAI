/**
 * One approval decision, from its claim to the record's answer.
 *
 * `/dashboard/approvals` and `/dashboard/document/[id]/ap-processing` are two
 * entry points to the same financial mutation, so there is exactly one
 * implementation of it: this file. Neither screen keeps its own copy of the
 * claim, the identity check, the unknown-outcome lock or the settlement — the
 * smaller copy is how the two of them ended up disagreeing.
 *
 * The rule it implements, in order:
 *
 *   1. claim the step on the shared record (the step's claim, inside the one
 *      lock every writer of those records takes) — a browser that cannot
 *      coordinate sends nothing at all;
 *   2. re-read the whole bound context after the claim was awaited, and give the
 *      claim back if anything moved;
 *   3. send the exact payload once, carrying this confirmation's exact-attempt
 *      id, and record what the server said;
 *   4. keep the lock on anything that is not the server's answer, and let the
 *      record settle it — never a pending read, never elapsed time.
 */

import {
  claimOf,
  claimStillHeld,
  claimDispatch,
  clearDispatch,
  decisionPayload,
  markDispatchInFlight,
  readStepDispatchEntries,
  releaseDispatch,
  retryPayloadOf,
  retryableDispatch,
  revalidateAfterClaim,
  settleDispatch,
  updateDispatchState,
  type ApprovalAttempt,
  type AttemptProblem,
  type DecisionPayload,
  type DispatchClaim,
  type DispatchScope,
  type DispatchSettlement,
  type DispatchState,
  type ApprovalDispatch,
} from "./approvalAttempt.ts";
import { decisionRefusalIsDefinitive, type AttemptOutcome } from "./approvalReadiness.ts";
import type { StepReadbackState } from "./approvalReadback.ts";
import type { RecordStorage } from "./recordStore.ts";

/**
 * Send one exact payload and answer what the route said about it: `committed`
 * or `replayed` from its own header, or `null` when the answer carried no
 * outcome — a 2xx whose header did not arrive settles nothing by itself, and
 * the record's readback is then the only thing that does.
 */
export type DispatchSend = (payload: DecisionPayload) => Promise<AttemptOutcome | null>;

export type DispatchRunResult =
  | { kind: "refused-claim"; reason: "storage" | "already-claimed" | "no-coordination" }
  | { kind: "refused-binding"; problem: AttemptProblem }
  | { kind: "answered"; claim: DispatchClaim; state: DispatchState; outcome: AttemptOutcome | null }
  | { kind: "unanswered"; claim: DispatchClaim; state: DispatchState; error: unknown };

/**
 * Send an attempt that already holds its claim, and record what came back.
 *
 * Shared by the first dispatch and by an explicit retry of the same attempt:
 * both send one exact payload, both settle the record the same way, and neither
 * lifts the lock on anything but the server's own answer.
 */
export async function sendClaimed(input: {
  storage: RecordStorage;
  claim: DispatchClaim;
  payload: DecisionPayload;
  send: DispatchSend;
}): Promise<
  | { state: "confirmed"; outcome: AttemptOutcome | null }
  | { state: "refused" | "unknown"; error: unknown }
> {
  markDispatchInFlight(input.claim.key);
  try {
    const outcome = await input.send(input.payload);
    // The route answered this exact attempt: it is recorded. The record's own
    // readback is still what the screen waits for before it unlocks.
    await updateDispatchState(input.storage, input.claim, "confirmed");
    return { state: "confirmed", outcome };
  } catch (error) {
    // Only a contract-proven refusal ends the attempt. A timeout, a lost
    // response, an abort, a 5xx, a 408, a 429 and any 4xx that is not a
    // published no-effect pair all leave the outcome unknown, and the lock with
    // it until the record itself answers.
    const state: DispatchState = decisionRefusalIsDefinitive(error) ? "refused" : "unknown";
    await updateDispatchState(input.storage, input.claim, state);
    return { state, error };
  } finally {
    // The request has settled: it can no longer land behind our back.
    releaseDispatch(input.claim.key);
  }
}

/**
 * Claim one exact decision attempt and, if it is still the one on screen, send
 * it once.
 *
 * `live` is read *after* the claim was awaited, because taking a claim is
 * asynchronous: a workspace switch, a sign-in as somebody else, a different step
 * or a changed record all have to refuse the dispatch rather than send a
 * decision for a record the operator is no longer reading.
 */
export async function runDispatch(input: {
  storage: RecordStorage;
  /** The immutable confirmation: identity, version, action, note, exact-attempt id. */
  bound: ApprovalAttempt;
  /** The workspace epoch the confirmation was opened in. */
  boundEpoch: number;
  /**
   * Reads the context as it is *now*: called after the claim has been awaited,
   * so a workspace switch, another sign-in, another step or a changed record all
   * refuse the dispatch instead of sending it.
   */
  live: () => { attempt: ApprovalAttempt | null; epoch: number; allowed: boolean };
  send: DispatchSend;
  /**
   * Told the moment the claim is held, before anything is sent. The record is
   * on the shared storage already, so the screen can lock on it and read the
   * approval record while the request is still on the wire.
   */
  onClaimed?: (claim: DispatchClaim) => void;
  now?: string;
}): Promise<DispatchRunResult> {
  const claimed = await claimDispatch(input.storage, input.bound, { now: input.now });
  if (!claimed.ok) return { kind: "refused-claim", reason: claimed.reason };
  const claim = claimed.claim;
  const live = input.live();
  const recheck = revalidateAfterClaim({
    bound: input.bound,
    live: live.attempt,
    boundEpoch: input.boundEpoch,
    liveEpoch: live.epoch,
    allowed: live.allowed,
  });
  if (!recheck.ok) {
    // Nothing was sent, so the claim is given back: it stands for a request that
    // never left the browser and must not lock this step.
    await clearDispatch(input.storage, claim);
    return { kind: "refused-binding", problem: recheck.problem };
  }
  input.onClaimed?.(claim);
  const sent = await sendClaimed({
    storage: input.storage,
    claim,
    payload: decisionPayload(input.bound),
    send: input.send,
  });
  if (sent.state === "confirmed") {
    return { kind: "answered", claim, state: sent.state, outcome: sent.outcome };
  }
  return { kind: "unanswered", claim, state: sent.state, error: sent.error };
}

export type DispatchRetryResult =
  | { kind: "no-retry"; reason: "missing" | "replaced" | "settled" | "unrecoverable" }
  | { kind: "answered"; claim: DispatchClaim; state: DispatchState; outcome: AttemptOutcome | null }
  | { kind: "unanswered"; claim: DispatchClaim; state: DispatchState; error: unknown };

/**
 * Repeat one unresolved attempt — the same step, decision, note and
 * exact-attempt id, so the route answers a replay instead of deciding twice.
 *
 * The lock is kept, and nothing is sent, when the exact payload cannot be
 * recovered or when the record is no longer the one this screen was holding:
 * an inexact retry is a second decision attempt, which is exactly what this is
 * here to prevent.
 */
export async function retryDispatch(input: {
  storage: RecordStorage;
  key: string;
  record: ApprovalDispatch;
  send: DispatchSend;
}): Promise<DispatchRetryResult> {
  const claim = claimOf(input.key, input.record);
  const live = readStepDispatchEntries(input.storage, {
    workspaceId: input.record.workspaceId,
    userId: input.record.userId,
    documentId: input.record.documentId,
    workflowId: input.record.workflowId,
    stepId: input.record.stepId,
  }).find((entry) => entry.key === input.key)?.record ?? null;
  if (!live) return { kind: "no-retry", reason: "missing" };
  if (!claimStillHeld(input.storage, claim)) return { kind: "no-retry", reason: "replaced" };
  if (!retryableDispatch(live)) return { kind: "no-retry", reason: "settled" };
  const payload = retryPayloadOf(live);
  if (!payload) return { kind: "no-retry", reason: "unrecoverable" };
  const sent = await sendClaimed({ storage: input.storage, claim, payload, send: input.send });
  if (sent.state === "confirmed") {
    return { kind: "answered", claim, state: sent.state, outcome: sent.outcome };
  }
  return { kind: "unanswered", claim, state: sent.state, error: sent.error };
}

/**
 * Settle the unresolved records of one exact step against what the record said.
 *
 * The rule is `settleDispatch` and it has two ways out, both of them the
 * server's answer: the record carries a decision for this step (settled, which
 * speaks for every attempt on it) or the route refused this exact attempt (a
 * statement about that attempt only). Everything else keeps its lock.
 *
 * A removal that cannot be coordinated is refused by `clearDispatch`, so the
 * record survives and the step stays locked — never the other way round.
 */
export async function settleStepRecords(input: {
  storage: RecordStorage;
  scope: DispatchScope;
  readback: StepReadbackState;
  /** Whether this tab had a request on the wire for a record *before* the read began. */
  inFlight: (key: string) => boolean;
}): Promise<{ verdict: DispatchSettlement; cleared: string[]; kept: string[] }> {
  const entries = readStepDispatchEntries(input.storage, input.scope);
  const decided = entries.map((entry) => ({
    key: entry.key,
    record: entry.record,
    verdict: settleDispatch({
      readback: input.readback,
      recordState: entry.record.state,
      requestInFlight: input.inFlight(entry.key),
    }),
  }));
  // A settled step speaks for every attempt on it; a refusal only for its own.
  const settled = decided.some((entry) => entry.verdict === "settled");
  const cleared: string[] = [];
  const kept: string[] = [];
  for (const entry of decided) {
    if (!settled && entry.verdict !== "refused") {
      kept.push(entry.key);
      continue;
    }
    const removed = await clearDispatch(input.storage, claimOf(entry.key, entry.record));
    (removed ? cleared : kept).push(entry.key);
  }
  const verdict: DispatchSettlement = settled
    ? "settled"
    : decided.some((entry) => entry.verdict === "refused")
      ? "refused"
      : "locked";
  return { verdict, cleared, kept };
}
