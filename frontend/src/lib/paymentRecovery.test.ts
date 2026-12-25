import { test } from "node:test";
import assert from "node:assert/strict";

import { createPaymentSubmitController } from "./paymentSubmit.ts";
import {
  createAttemptStorage,
  PAYMENT_ATTEMPT_STORAGE_KEY,
  type AttemptStorageAdapter,
} from "./paymentAttemptStore.ts";

const PRINCIPAL = "user-1";
const WS_A = "ws-a";
const WS_B = "ws-b";
const DOC = "doc-1";
const INSTRUCTION = "instr-77";

function memoryAdapter(seed?: string): AttemptStorageAdapter & { dump(): string | null; failWrites: boolean } {
  let value: string | null = seed ?? null;
  const adapter = {
    failWrites: false,
    getItem(key: string) {
      return key === PAYMENT_ATTEMPT_STORAGE_KEY ? value : null;
    },
    setItem(key: string, next: string) {
      if (key !== PAYMENT_ATTEMPT_STORAGE_KEY) return;
      if (adapter.failWrites) throw new Error("QuotaExceededError");
      value = next;
    },
    dump() {
      return value;
    },
  };
  return adapter;
}

function intent(over: Record<string, unknown> = {}) {
  return {
    canAuthorize: true,
    documentId: DOC,
    executionState: "uploaded",
    valueDate: "2026-12-24",
    hasInstruction: false,
    cancelReason: null,
    principalId: PRINCIPAL,
    workspaceId: WS_A,
    workspaceEpoch: 1,
    ...over,
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function httpError(status: number) {
  const error = new Error(`status ${status}`) as Error & { response?: { status: number } };
  error.response = { status };
  return error;
}

/** A read receipt far enough in the future to judge attempts created "now". */
const READ_AT = () => Date.now() + 60_000;

function receipt(over: Record<string, unknown> = {}) {
  return {
    principalId: PRINCIPAL,
    workspaceId: WS_A,
    workspaceEpoch: 99,
    documentId: DOC,
    readAt: READ_AT(),
    readable: true,
    complete: true,
    instructions: [],
    ...over,
  };
}

function makeController(adapter: AttemptStorageAdapter, record: (input: unknown) => Promise<void>, extra: Record<string, unknown> = {}) {
  return createPaymentSubmitController({
    record,
    adapter,
    ...extra,
  });
}

/* ── 1. Rapid duplicate submission ─────────────────────────────────────────── */

test("rapid duplicate submission sends exactly one request", async () => {
  const adapter = memoryAdapter();
  const pending = deferred();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    await pending.promise;
  });

  const all = [controller.submit(intent()), controller.submit(intent()), controller.submit(intent())];
  pending.resolve();
  const results = await Promise.all(all);

  assert.equal(calls, 1);
  assert.equal(results.filter((r) => r.status === "recorded").length, 1);
  assert.equal(results.filter((r) => r.status === "refused").length, 2);
  assert.deepEqual(controller.snapshot().attempts, []);
});

/* ── 2. Lost scheduling response ───────────────────────────────────────────── */

test("a lost scheduling response leaves a durable unresolved attempt that blocks replay with a changed state or date", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    throw new Error("socket hang up");
  }, { statusOf: () => null });

  const first = await controller.submit(intent());
  assert.equal(first.status, "ambiguous");
  assert.equal(calls, 1);

  const stored = JSON.parse(adapter.dump() ?? "{}")[PRINCIPAL];
  assert.equal(stored.length, 1);
  assert.equal(stored[0].documentId, DOC);
  assert.equal(stored[0].workspaceId, WS_A);
  assert.equal(stored[0].operation, "schedule");

  // A different state or a different value date would produce a different
  // idempotency key, so the service would create a second instruction.
  const changedState = await controller.submit(intent({ executionState: "in_transit" }));
  const changedDate = await controller.submit(intent({ valueDate: "2026-12-26" }));
  assert.equal(changedState.status, "refused");
  assert.equal(changedDate.status, "refused");
  assert.equal(calls, 1, "no second payment instruction can be requested");
});

/* ── 3. Lost cancellation response ─────────────────────────────────────────── */

test("a lost cancellation response keeps the exact instruction bound and blocks a second cancellation", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    throw new Error("timeout");
  }, { statusOf: () => null });

  const result = await controller.submit(
    intent({ executionState: "rejected", hasInstruction: true, cancelReason: "customer cancelled", instructionId: INSTRUCTION }),
  );
  assert.equal(result.status, "ambiguous");

  const stored = JSON.parse(adapter.dump() ?? "{}")[PRINCIPAL];
  assert.equal(stored[0].operation, "cancel");
  assert.equal(stored[0].instructionId, INSTRUCTION);

  const again = await controller.submit(
    intent({ executionState: "rejected", hasInstruction: true, cancelReason: "customer cancelled", instructionId: INSTRUCTION }),
  );
  assert.equal(again.status, "refused");
  assert.equal(calls, 1);
});

/* ── 4. Two separate ambiguous documents ───────────────────────────────────── */

test("two ambiguous documents are preserved independently and neither overwrites the other", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    throw new Error("timeout");
  }, { statusOf: () => null });

  const a = await controller.submit(intent({ documentId: "doc-a" }));
  const b = await controller.submit(intent({ documentId: "doc-b" }));
  assert.equal(a.status, "ambiguous");
  assert.equal(b.status, "ambiguous");
  assert.equal(calls, 2);

  const stored = JSON.parse(adapter.dump() ?? "{}")[PRINCIPAL];
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map((s: { documentId: string }) => s.documentId).sort(), ["doc-a", "doc-b"]);

  assert.equal((await controller.submit(intent({ documentId: "doc-a" }))).status, "refused");
  assert.equal((await controller.submit(intent({ documentId: "doc-b" }))).status, "refused");
  assert.equal(calls, 2);
});

/* ── 5. Reload with an unresolved attempt ──────────────────────────────────── */

test("a reload keeps the unresolved attempt: a fresh controller over the same storage refuses", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const first = makeController(adapter, async () => {
    calls += 1;
    throw new Error("timeout");
  }, { statusOf: () => null });
  await first.submit(intent());
  assert.equal(calls, 1);

  // A reload builds a brand new controller with empty component memory.
  const afterReload = makeController(adapter, async () => {
    calls += 1;
  });
  const attempt = await afterReload.submit(intent({ executionState: "in_transit" }));
  assert.equal(attempt.status, "refused");
  assert.equal(calls, 1);
  assert.equal(afterReload.unresolved(PRINCIPAL, WS_A).length, 1);
});

/* ── 6. Corrupted attempt storage ──────────────────────────────────────────── */

test("corrupted attempt storage fails closed: nothing is dispatched", async () => {
  const adapter = memoryAdapter("{ this is not json");
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });

  const result = await controller.submit(intent());
  assert.equal(result.status, "refused");
  assert.match(result.status === "refused" ? result.reason : "", /could not be read/);
  assert.equal(calls, 0);
  assert.equal(controller.snapshot().storage, "corrupted");
});

test("a structurally wrong attempt record is also treated as corrupted", async () => {
  const bad = JSON.stringify({ [PRINCIPAL]: [{ id: "x", workspaceId: WS_A }] });
  const adapter = memoryAdapter(bad);
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });
  assert.equal((await controller.submit(intent())).status, "refused");
  assert.equal(calls, 0);
});

/* ── 7. Storage unavailable before dispatch ────────────────────────────────── */

test("storage that cannot be written refuses the submission before anything is sent", async () => {
  const adapter = memoryAdapter();
  adapter.failWrites = true;
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });

  const result = await controller.submit(intent());
  assert.equal(result.status, "refused");
  assert.match(result.status === "refused" ? result.reason : "", /storage is blocked/);
  assert.equal(calls, 0, "no request may leave without a durable attempt");

  adapter.failWrites = false;
  assert.equal((await controller.submit(intent())).status, "recorded");
  assert.equal(calls, 1);
});

test("a missing browser storage adapter refuses rather than dispatching unprotected", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
    },
    storage: createAttemptStorage(null),
  });
  assert.equal((await controller.submit(intent())).status, "refused");
  assert.equal(calls, 0);
});

/* ── 8. Stale, incomplete or failed instruction readback ───────────────────── */

test("a stale or incomplete readback never clears an unresolved attempt, even when it lists nothing", async () => {
  const adapter = memoryAdapter();
  const controller = makeController(adapter, async () => {
    throw new Error("timeout");
  }, { statusOf: () => null });
  await controller.submit(intent());

  const stale = controller.reconcile(receipt({ readAt: 0 }));
  const partial = controller.reconcile(receipt({ complete: false }));
  const unreadable = controller.reconcile(receipt({ readable: false }));
  assert.equal(stale.resolved.length, 0);
  assert.equal(partial.resolved.length, 0);
  assert.equal(unreadable.resolved.length, 0);
  assert.equal(stale.unresolved.length, 1);
  assert.equal(stale.rejected, "stale");
  assert.equal(partial.rejected, "incomplete");
  assert.equal(unreadable.rejected, "unreadable");

  // Absence from a fresh, complete list is still not proof that nothing exists.
  const empty = controller.reconcile(receipt());
  assert.equal(empty.resolved.length, 0);
  assert.equal(empty.unresolved.length, 1);
  assert.equal(controller.snapshot().attempts.length, 1);
});

test("the exact idempotency key in a fresh complete readback resolves the attempt", async () => {
  const adapter = memoryAdapter();
  let capturedKey = "";
  const controller = makeController(adapter, async (input) => {
    capturedKey = (input as { idempotencyKey: string }).idempotencyKey;
    throw new Error("timeout");
  }, { statusOf: () => null });

  const result = await controller.submit(intent());
  assert.equal(result.status, "ambiguous");
  assert.equal(capturedKey, "doc-1:uploaded:2026-12-24");

  const reconciled = controller.reconcile(
    receipt({ instructions: [{ id: "instr-1", idempotencyKey: capturedKey, status: "requested" }] }),
  );
  assert.equal(reconciled.resolved.length, 1);
  assert.equal(reconciled.unresolved.length, 0);
  assert.deepEqual(controller.snapshot().attempts, []);
});

test("a cancellation attempt resolves only on the exact instruction showing cancelled", async () => {
  const adapter = memoryAdapter();
  const controller = makeController(adapter, async () => {
    throw new Error("timeout");
  }, { statusOf: () => null });

  await controller.submit(
    intent({ executionState: "rejected", hasInstruction: true, cancelReason: "customer cancelled", instructionId: INSTRUCTION }),
  );

  const wrongInstruction = controller.reconcile(
    receipt({ instructions: [{ id: "instr-99", idempotencyKey: "x", status: "cancelled" }] }),
  );
  assert.equal(wrongInstruction.resolved.length, 0);

  const notCancelled = controller.reconcile(
    receipt({ instructions: [{ id: INSTRUCTION, idempotencyKey: "x", status: "requested" }] }),
  );
  assert.equal(notCancelled.resolved.length, 0);

  const exact = controller.reconcile(
    receipt({ instructions: [{ id: INSTRUCTION, idempotencyKey: "x", status: "cancelled" }] }),
  );
  assert.equal(exact.resolved.length, 1);
});

/* ── 9. Wrong cancellation instruction ─────────────────────────────────────── */

test("a cancellation that does not name an instruction is refused before storage and network", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });

  const result = await controller.submit(
    intent({ executionState: "rejected", hasInstruction: true, cancelReason: "customer cancelled" }),
  );
  assert.equal(result.status, "refused");
  assert.equal(calls, 0);
  assert.equal(adapter.dump(), null);
});

/* ── 10. Workspace A→B→A transitions ───────────────────────────────────────── */

test("workspace A→B→A preserves the uncertainty and blocks a duplicate in A", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    throw new Error("timeout");
  }, { statusOf: () => null });

  await controller.submit(intent({ workspaceId: WS_A, workspaceEpoch: 1 }));

  // Switch to B: B is not blocked by A's attempt.
  const inB = await controller.submit(intent({ documentId: "doc-b", workspaceId: WS_B, workspaceEpoch: 2 }));
  assert.equal(inB.status, "ambiguous");
  assert.equal(calls, 2);

  // Back to A: the original attempt is still there.
  const backInA = await controller.submit(intent({ workspaceId: WS_A, workspaceEpoch: 3 }));
  assert.equal(backInA.status, "refused");
  assert.equal(calls, 2);
  assert.equal(controller.unresolved(PRINCIPAL, WS_A).length, 1);
  assert.equal(controller.unresolved(PRINCIPAL, WS_B).length, 1);
});

test("an answer that arrives after a workspace switch is reported stale, not recorded", async () => {
  const adapter = memoryAdapter();
  const pending = deferred();
  let epoch = 1;
  const controller = makeController(adapter, async () => {
    await pending.promise;
  }, { currentEpoch: () => epoch });

  const attempt = controller.submit(intent({ workspaceEpoch: 1 }));
  epoch = 2;
  pending.resolve();
  assert.equal((await attempt).status, "stale");
});

/* ── 11. Document and workspace identity mismatch ──────────────────────────── */

test("attempts never leak across principals, workspaces or documents", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    throw new Error("timeout");
  }, { statusOf: () => null });

  await controller.submit(intent({ documentId: "doc-a", workspaceId: WS_A }));
  assert.equal(calls, 1);

  // Different document, different workspace, different principal: all allowed.
  assert.equal((await controller.submit(intent({ documentId: "doc-b", workspaceId: WS_A }))).status, "ambiguous");
  assert.equal((await controller.submit(intent({ documentId: "doc-a", workspaceId: WS_B }))).status, "ambiguous");
  assert.equal(
    (await controller.submit(intent({ documentId: "doc-a", workspaceId: WS_A, principalId: "user-2" }))).status,
    "ambiguous",
  );
  assert.equal(calls, 4);

  // Same document in the same workspace for the same principal is still blocked.
  assert.equal((await controller.submit(intent({ documentId: "doc-a", workspaceId: WS_A }))).status, "refused");
  assert.equal(calls, 4);
});

test("a submission without a principal or workspace is refused", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });
  assert.equal((await controller.submit(intent({ principalId: null }))).status, "refused");
  assert.equal((await controller.submit(intent({ workspaceId: null }))).status, "refused");
  assert.equal(calls, 0);
});

/* ── 12. Definitive refusal followed by legitimate correction ──────────────── */

test("a documented 4xx refusal clears the attempt so a corrected submission can be made", async () => {
  const adapter = memoryAdapter();
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
    if (calls === 1) throw httpError(422);
  });

  const refused = await controller.submit(intent());
  assert.equal(refused.status, "rejected");
  assert.deepEqual(controller.snapshot().attempts, []);

  const corrected = await controller.submit(intent({ executionState: "in_transit" }));
  assert.equal(corrected.status, "recorded");
  assert.equal(calls, 2);
  assert.deepEqual(controller.snapshot().attempts, []);
});

test("401, 408, 409, 425, 429 and 5xx keep the uncertainty", async () => {
  for (const status of [401, 408, 409, 425, 429, 500, 502, 503]) {
    const adapter = memoryAdapter();
    let calls = 0;
    const controller = makeController(adapter, async () => {
      calls += 1;
      throw httpError(status);
    });
    const result = await controller.submit(intent());
    assert.equal(result.status, "ambiguous", `status ${status} must keep the uncertainty`);
    assert.equal(controller.snapshot().attempts.length, 1, `status ${status} must keep the attempt`);
    assert.equal((await controller.submit(intent({ executionState: "in_transit" }))).status, "refused");
    assert.equal(calls, 1);
  }
});

/* ── 13. Background / crash recovery ───────────────────────────────────────── */

test("a pending attempt left by a crashed tab still blocks after reload", async () => {
  const crashed = JSON.stringify({
    [PRINCIPAL]: [
      {
        id: "pa-stale-1",
        principalId: PRINCIPAL,
        workspaceId: WS_A,
        documentId: DOC,
        operation: "schedule",
        instructionId: null,
        idempotencyKey: "doc-1:uploaded:2026-12-24",
        state: "pending",
        createdAt: "2026-12-24T21:00:00.000Z",
        epoch: 1,
      },
    ],
  });
  const adapter = memoryAdapter(crashed);
  let calls = 0;
  const controller = makeController(adapter, async () => {
    calls += 1;
  });
  assert.equal((await controller.submit(intent())).status, "refused");
  assert.equal(calls, 0);
});

/* ── 14. Identity-bound read receipts ─────────────────────────────────────── */

test("a receipt is judged against the principal, workspace and document it names", async () => {
  const adapter = memoryAdapter();
  const controller = makeController(adapter, async () => {
    throw new Error("timeout");
  }, { statusOf: () => null });
  await controller.submit(intent());

  // A receipt for another principal cannot read this ledger at all.
  const otherPrincipal = controller.reconcile(receipt({ principalId: "user-2" }));
  assert.equal(otherPrincipal.resolved.length, 0);
  // A receipt for another workspace cannot clear this workspace's attempt.
  const otherWorkspace = controller.reconcile(receipt({ workspaceId: WS_B }));
  assert.equal(otherWorkspace.resolved.length, 0);
  // A receipt for another document cannot clear this document's attempt.
  const otherDocument = controller.reconcile(receipt({ documentId: "doc-9" }));
  assert.equal(otherDocument.resolved.length, 0);
  assert.equal(controller.snapshot().attempts.length, 1);
});

test("an empty or malformed receipt can never clear an attempt", async () => {
  const adapter = memoryAdapter();
  const controller = makeController(adapter, async () => {
    throw new Error("timeout");
  }, { statusOf: () => null });
  await controller.submit(intent());

  for (const bad of [
    receipt({ instructions: [] }),
    receipt({ instructions: [] as unknown as [] , complete: false }),
    receipt({ readable: false }),
    receipt({ principalId: null }),
    receipt({ workspaceId: null }),
  ]) {
    const result = controller.reconcile(bad);
    assert.equal(result.resolved.length, 0);
  }
  assert.equal(controller.snapshot().attempts.length, 1);
});

test("one attempt's freshness cannot be applied to another attempt", async () => {
  const adapter = memoryAdapter();
  const controller = makeController(adapter, async () => {
    throw new Error("timeout");
  }, { statusOf: () => null });

  // doc-old is dispatched "now"; we then pretend its receipt covers a second
  // attempt created later. The later attempt must not be resolved by the older read.
  await controller.submit(intent({ documentId: "doc-old" }));
  const attempts = controller.snapshot().attempts;
  assert.equal(attempts.length, 1);

  const key = attempts[0].idempotencyKey;
  // The receipt predates a newer attempt for the same document.
  const laterAttemptCreatedAt = Date.parse(attempts[0].createdAt) + 5000;
  const earlyReceipt = receipt({
    documentId: "doc-old",
    readAt: laterAttemptCreatedAt - 6000,
    instructions: [{ id: "instr-1", idempotencyKey: key, status: "requested" }],
  });
  const staleResult = controller.reconcile(earlyReceipt);
  assert.equal(staleResult.resolved.length, 0);
  assert.equal(staleResult.rejected, "stale");
  assert.equal(controller.snapshot().attempts.length, 1);

  // A receipt taken after the attempt resolves it.
  const freshResult = controller.reconcile(
    receipt({
      documentId: "doc-old",
      readAt: laterAttemptCreatedAt + 1000,
      instructions: [{ id: "instr-1", idempotencyKey: key, status: "requested" }],
    }),
  );
  assert.equal(freshResult.resolved.length, 1);
});

test("a stale successful response does not erase the unresolved marker across a workspace switch", async () => {
  const adapter = memoryAdapter();
  const pending = deferred();
  let epoch = 1;
  const controller = makeController(adapter, async () => {
    await pending.promise;
  }, { currentEpoch: () => epoch });

  const attempt = controller.submit(intent({ workspaceEpoch: 1 }));
  epoch = 2; // the switch happens while the request is in flight
  pending.resolve();
  const result = await attempt;
  assert.equal(result.status, "stale");
  // The marker survives: the new workspace cannot vouch for the old workspace's write.
  assert.equal(controller.snapshot().attempts.length, 1);
  assert.equal(controller.snapshot().attempts[0].state, "unresolved");
  // And it still blocks a duplicate.
  assert.equal((await controller.submit(intent({ workspaceId: WS_A }))).status, "refused");
});
