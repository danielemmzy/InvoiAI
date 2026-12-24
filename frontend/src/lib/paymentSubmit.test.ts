import { test } from "node:test";
import assert from "node:assert/strict";

import { createPaymentSubmitController } from "./paymentSubmit.ts";

const AUTHORIZE = "pay" + "ments:authorize";

function baseIntent(over: Record<string, unknown> = {}) {
  return {
    canAuthorize: true,
    documentId: "doc-1",
    executionState: "uploaded",
    valueDate: "2026-12-24",
    hasInstruction: false,
    cancelReason: null,
    workspaceId: "ws-a",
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

test("a second press while the first is in flight never reaches the mutation boundary", async () => {
  const pending = deferred();
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      await pending.promise;
    },
    currentWorkspaceId: () => "ws-a",
  });

  const first = controller.submit(baseIntent());
  const second = await controller.submit(baseIntent());
  pending.resolve();
  const firstResult = await first;

  assert.equal(calls, 1, "exactly one outgoing mutation");
  assert.equal(firstResult.status, "recorded");
  assert.equal(second.status, "refused");
  assert.equal(second.status === "refused" ? second.mutations : -1, 0);
  assert.equal(controller.snapshot().mutations, 1);
});

test("three rapid presses produce one mutation, not three", async () => {
  const pending = deferred();
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      await pending.promise;
    },
    currentWorkspaceId: () => "ws-a",
  });

  const all = [controller.submit(baseIntent()), controller.submit(baseIntent()), controller.submit(baseIntent())];
  pending.resolve();
  const results = await Promise.all(all);

  assert.equal(calls, 1);
  assert.equal(results.filter((r) => r.status === "recorded").length, 1);
  assert.equal(results.filter((r) => r.status === "refused").length, 2);
});

test("an ambiguous outcome blocks a replay even when the user changes the state or the date", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      throw new Error("socket hang up");
    },
    currentWorkspaceId: () => "ws-a",
    statusOf: () => null,
  });

  const first = await controller.submit(baseIntent());
  assert.equal(first.status, "ambiguous");
  assert.equal(calls, 1);

  // A different state would produce a different idempotency key, so the backend
  // would create a second instruction. The gate must refuse it.
  const replay = await controller.submit(baseIntent({ executionState: "in_transit", valueDate: "2026-12-25" }));
  assert.equal(replay.status, "refused");
  assert.equal(calls, 1, "no second mutation while the outcome is unknown");
  assert.equal(controller.snapshot().unresolvedDocumentId, "doc-1");
});

test("a 5xx answer is ambiguous, a 4xx answer is a definite refusal", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      const error = new Error("boom") as Error & { response?: { status: number } };
      error.response = { status: calls === 1 ? 422 : 503 };
      throw error;
    },
    currentWorkspaceId: () => "ws-a",
  });

  const unprocessable = await controller.submit(baseIntent());
  assert.equal(unprocessable.status, "rejected");
  // Nothing was created, so a corrected submission may go out.
  const unavailable = await controller.submit(baseIntent({ documentId: "doc-2" }));
  assert.equal(unavailable.status, "ambiguous");
  assert.equal(calls, 2);
  assert.equal(controller.snapshot().unresolvedDocumentId, "doc-2");
});

test("readback that finds the key clears the uncertainty and reports it as recorded", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      throw new Error("timeout");
    },
    currentWorkspaceId: () => "ws-a",
    statusOf: () => null,
  });

  const attempt = await controller.submit(baseIntent());
  assert.equal(attempt.status, "ambiguous");
  const key = attempt.status === "ambiguous" ? attempt.key : "";

  assert.equal(controller.readback("doc-1", [key]), "recorded");
  assert.equal(controller.snapshot().unresolvedDocumentId, null);
  assert.equal(calls, 1);
});

test("readback that does not find the key allows a retry with the same key", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
      if (calls === 1) throw new Error("timeout");
    },
    currentWorkspaceId: () => "ws-a",
    statusOf: () => null,
  });

  const first = await controller.submit(baseIntent());
  assert.equal(first.status, "ambiguous");
  assert.equal(controller.readback("doc-1", []), "not_recorded");
  const retry = await controller.submit(baseIntent());
  assert.equal(retry.status, "recorded");
  assert.equal(calls, 2);
});

test("a readback that itself fails leaves the uncertainty in place", async () => {
  const controller = createPaymentSubmitController({
    record: async () => {
      throw new Error("timeout");
    },
    currentWorkspaceId: () => "ws-a",
    statusOf: () => null,
  });

  await controller.submit(baseIntent());
  assert.equal(controller.readback("doc-1", null), "unknown");
  assert.equal(controller.snapshot().unresolvedDocumentId, "doc-1");
  const blocked = await controller.submit(baseIntent());
  assert.equal(blocked.status, "refused");
});

test("an answer that arrives after a workspace switch is discarded as stale", async () => {
  let workspace = "ws-a";
  const pending = deferred();
  const controller = createPaymentSubmitController({
    record: async () => {
      await pending.promise;
    },
    currentWorkspaceId: () => workspace,
  });

  const attempt = controller.submit(baseIntent({ workspaceId: "ws-a" }));
  workspace = "ws-b";
  pending.resolve();
  const result = await attempt;

  assert.equal(result.status, "stale");
});

test("an unsupported paid state and a missing grant never reach the mutation boundary", async () => {
  let calls = 0;
  const controller = createPaymentSubmitController({
    record: async () => {
      calls += 1;
    },
    currentWorkspaceId: () => "ws-a",
  });

  const paid = await controller.submit(baseIntent({ executionState: "paid" }));
  const noGrant = await controller.submit(baseIntent({ canAuthorize: false }));
  const cancelWithoutInstruction = await controller.submit(
    baseIntent({ executionState: "rejected", cancelReason: "customer cancelled" }),
  );

  assert.equal(paid.status, "refused");
  assert.equal(noGrant.status, "refused");
  assert.equal(cancelWithoutInstruction.status, "refused");
  assert.equal(calls, 0);
  assert.equal(controller.snapshot().mutations, 0);
});

test("the idempotency key is the one the lifecycle module produced", async () => {
  const seen: string[] = [];
  const controller = createPaymentSubmitController({
    record: async (input) => {
      seen.push(input.idempotencyKey);
    },
    currentWorkspaceId: () => "ws-a",
  });

  const result = await controller.submit(baseIntent());
  assert.equal(result.status, "recorded");
  assert.deepEqual(seen, ["doc-1:uploaded:2026-12-24"]);
});
