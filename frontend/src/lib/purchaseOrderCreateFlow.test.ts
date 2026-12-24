import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyCreateError,
  createPurchaseOrderSubmitter,
  lookupConfirmsAttempt,
  readbackConfirms,
  type PoCreateInput,
  type PoRecord,
} from "./purchaseOrderCreateFlow.ts";
import { readPurchaseOrderAttempt, type StorageLike } from "./purchaseOrderAttemptStore.ts";

function fakeStorage(initial: Record<string, string> = {}, failWrites = false): StorageLike {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      if (failWrites) throw new Error("quota exceeded");
      data[k] = v;
    },
  };
}

const INPUT: PoCreateInput = {
  po_number: "PO-1042",
  vendor_id: "vendor-1",
  amount: 1250.5,
  currency: "GBP",
  description: "Office supplies",
  issued_date: "2026-12-24",
  expiry_date: null,
};

const CREATED: PoRecord = { id: "po-1", po_number: "PO-1042", vendor_id: "vendor-1", amount: 1250.5, currency: "GBP" };

function deps(overrides: Partial<Parameters<typeof createPurchaseOrderSubmitter>[0]> = {}) {
  const calls = { create: 0, readback: 0 };
  let current = true;
  const base = {
    workspaceId: "ws-1",
    storage: fakeStorage(),
    create: async () => { calls.create += 1; return CREATED; },
    readback: async () => { calls.readback += 1; return CREATED; },
    isWorkspaceCurrent: () => current,
    newId: () => "attempt-1",
    now: () => Date.UTC(2026, 11, 24),
    ...overrides,
  };
  return { base, calls, setCurrent: (v: boolean) => { current = v; } };
}

test("happy path: one create, verified by readback, attempt cleared", async () => {
  const { base, calls } = deps();
  const s = createPurchaseOrderSubmitter(base);
  const out = await s.submit(INPUT);
  assert.equal(out.kind, "created");
  if (out.kind === "created") assert.equal(out.record.po_number, "PO-1042");
  assert.equal(calls.create, 1);
  assert.equal(calls.readback, 1);
  assert.equal(readPurchaseOrderAttempt("ws-1", "PO-1042", base.storage), null);
});

test("rapid double-click dispatches exactly one POST", async () => {
  const { base, calls } = deps();
  const s = createPurchaseOrderSubmitter(base);
  const [a, b] = await Promise.all([s.submit(INPUT), s.submit(INPUT)]);
  assert.equal(calls.create, 1);
  const kinds = [a.kind, b.kind].sort();
  assert.deepEqual(kinds, ["blocked", "created"]);
});

test("lost response leaves an unresolved attempt and blocks a second create", async () => {
  const { base, calls } = deps({
    create: async () => { calls.create += 1; throw new Error("Network Error"); },
  });
  const s = createPurchaseOrderSubmitter(base);
  const first = await s.submit(INPUT);
  assert.equal(first.kind, "unresolved");
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", base.storage));
  const second = await s.submit(INPUT);
  assert.equal(second.kind, "blocked");
  if (second.kind === "blocked") assert.equal(second.reason, "unresolved_attempt");
  assert.equal(calls.create, 1, "a second POST must never be dispatched");
});

test("a documented refusal clears the attempt and allows correction", async () => {
  const err = Object.assign(new Error("validation failed"), { response: { status: 422 } });
  let attempt = 0;
  const { base, calls } = deps({
    create: async () => { calls.create += 1; attempt += 1; if (attempt === 1) throw err; return CREATED; },
    readback: async () => CREATED,
  });
  const s = createPurchaseOrderSubmitter(base);
  const first = await s.submit(INPUT);
  assert.equal(first.kind, "refused");
  assert.equal(readPurchaseOrderAttempt("ws-1", "PO-1042", base.storage), null);
  const second = await s.submit(INPUT);
  assert.equal(second.kind, "created");
  assert.equal(calls.create, 2);
});

test("close/reopen and reload see the same unresolved attempt (scoped storage)", async () => {
  const storage = fakeStorage();
  const first = createPurchaseOrderSubmitter({
    ...deps({ storage }).base,
    create: async () => { throw Object.assign(new Error("down"), { response: { status: 503 } }); },
  });
  await first.submit(INPUT);

  // Reopen/reload: a brand-new submitter reads the same storage.
  const { base, calls } = deps({ storage });
  const reopened = createPurchaseOrderSubmitter(base);
  assert.ok(reopened.pending("PO-1042"));
  const again = await reopened.submit(INPUT);
  assert.equal(again.kind, "blocked");
  assert.equal(calls.create, 0);
});

test("an attempt never leaks into another workspace", async () => {
  const storage = fakeStorage();
  const { base } = deps({ storage, create: async () => { throw new Error("Network Error"); } });
  await createPurchaseOrderSubmitter(base).submit(INPUT);
  const other = createPurchaseOrderSubmitter({ ...deps({ storage, workspaceId: "ws-2" }).base });
  const out = await other.submit(INPUT);
  assert.equal(out.kind, "created");
});

test("stale workspace: no completion is shown after a workspace switch", async () => {
  let resolveCreate: (r: PoRecord) => void = () => {};
  const pending = new Promise<PoRecord>((res) => { resolveCreate = res; });
  let current = true;
  const storage = fakeStorage();
  const s = createPurchaseOrderSubmitter({
    ...deps({ storage }).base,
    create: () => pending,
    isWorkspaceCurrent: () => current,
  });
  const p = s.submit(INPUT);
  current = false;
  resolveCreate(CREATED);
  const out = await p;
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "workspace_changed");
});

test("wrong readback identity is unresolved, not success", async () => {
  const { base, calls } = deps({
    readback: async () => ({ ...CREATED, amount: 999 }),
  });
  const s = createPurchaseOrderSubmitter(base);
  const out = await s.submit(INPUT);
  assert.equal(out.kind, "unresolved");
  assert.equal(calls.create, 1);
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", base.storage));
});

test("unreadable confirmation is unresolved", async () => {
  const { base } = deps({ readback: async () => { throw new Error("502"); } });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "unresolved");
});

test("unavailable attempt storage fails closed — no POST is dispatched", async () => {
  const { base, calls } = deps({ storage: fakeStorage({}, true) });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "storage_unavailable");
  assert.equal(calls.create, 0);
});

test("readbackConfirms compares identity, not just the PO number", () => {
  assert.equal(readbackConfirms(CREATED, CREATED), true);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, id: "po-2" }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, vendor_id: "vendor-2" }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: 1251 }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: "USD" }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, po_number: "PO-9" }), false);
});

test("register lookup resolves an attempt only on an exact identity match", () => {
  const attempt = {
    id: "attempt-1",
    workspaceId: "ws-1",
    poNumber: "PO-1042",
    request: { ...INPUT },
    createdAt: "2026-12-24T00:00:00.000Z",
  };
  assert.ok(lookupConfirmsAttempt(attempt, [CREATED]));
  assert.equal(lookupConfirmsAttempt(attempt, [{ ...CREATED, vendor_id: "vendor-9" }]), null);
  assert.equal(lookupConfirmsAttempt(attempt, []), null);
});

test("classifyCreateError separates documented refusals from uncertain outcomes", () => {
  assert.equal(classifyCreateError({ response: { status: 422 } }), "refused");
  assert.equal(classifyCreateError({ response: { status: 403 } }), "refused");
  assert.equal(classifyCreateError({ response: { status: 408 } }), "uncertain");
  assert.equal(classifyCreateError({ response: { status: 500 } }), "uncertain");
  assert.equal(classifyCreateError(new Error("network")), "uncertain");
});

// ---------------------------------------------------------------------------
// Kevin's successor review — three bounded purchase-order safety findings.
// Each test below fails against the previous implementation.
// ---------------------------------------------------------------------------

const ATTEMPT_KEY = "invoiai.purchase-order-attempts.v1";

test("finding 1: malformed attempt storage fails closed — no POST is dispatched", async () => {
  const { base, calls } = deps({ storage: fakeStorage({ [ATTEMPT_KEY]: "{not valid json" }) });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "attempt_store_unreadable");
  assert.equal(calls.create, 0, "an unreadable store is not proof that no attempt is unresolved");
});

test("finding 1: a truncated attempt record fails closed — no POST is dispatched", async () => {
  // A record that lost its identity cannot be matched to a PO number, so the whole
  // store is untrustworthy rather than silently treated as empty.
  const truncated = JSON.stringify({ "ws-1:PO-9999": { workspaceId: "ws-1", poNumber: "PO-9999" } });
  const { base, calls } = deps({ storage: fakeStorage({ [ATTEMPT_KEY]: truncated }) });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "attempt_store_unreadable");
  assert.equal(calls.create, 0);
});

test("finding 1: a store whose read throws fails closed — no POST is dispatched", async () => {
  const throwing: StorageLike = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("SecurityError"); },
  };
  const { base, calls } = deps({ storage: throwing });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "attempt_store_unreadable");
  assert.equal(calls.create, 0);
});

test("finding 1: an unreadable store never lets a settling call erase unresolved state", async () => {
  const storage = fakeStorage({ [ATTEMPT_KEY]: "[1,2,3]" });
  const submitter = createPurchaseOrderSubmitter(deps({ storage }).base);
  assert.equal(submitter.isStoreReadable(), false);
  assert.equal(submitter.pending("PO-1042"), null);
  // A read-only settle must not rewrite the damaged store into an empty one.
  submitter.resolve("PO-1042");
  assert.equal(storage.getItem(ATTEMPT_KEY), "[1,2,3]");
});

test("finding 2: a missing amount on either side never confirms the readback", () => {
  assert.equal(readbackConfirms({ ...CREATED, amount: undefined as unknown as number }, CREATED), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: undefined as unknown as number }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: null as unknown as number }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: "" as unknown as number }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: true as unknown as number }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: Number.NaN }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: Number.POSITIVE_INFINITY }), false);
});

test("finding 2: money is compared exactly, not rounded or coerced", () => {
  // 2 decimal places is not a licence to round a difference away.
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: 1250.501 }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: "1250.50" }), true, "same decimal value as a string");
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: " 1250.5 " }), true);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: "1,250.50" }), false, "a non-decimal format is not an amount");
  assert.equal(readbackConfirms(CREATED, { ...CREATED, amount: "1250.5.0" }), false);
});

test("finding 2: a missing or mismatched currency is not a match", () => {
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: null }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: "" }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: undefined }), false);
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: "gbp" }), true, "case-insensitive code");
  assert.equal(readbackConfirms(CREATED, { ...CREATED, currency: " GBP " }), true);
  assert.equal(readbackConfirms({ ...CREATED, currency: null }, { ...CREATED, currency: null }), false, "two unknowns are still unknown");
});

test("finding 3: a workspace switch before dispatch blocks the POST", async () => {
  let current = true;
  const { base, calls } = deps({ isWorkspaceCurrent: () => current });
  const s = createPurchaseOrderSubmitter(base);
  current = false;
  const out = await s.submit(INPUT);
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "workspace_changed");
  assert.equal(calls.create, 0);
});

test("finding 3: a workspace switch during the readback is not reported as success", async () => {
  let resolveReadback: (r: PoRecord) => void = () => {};
  const pendingReadback = new Promise<PoRecord>((res) => { resolveReadback = res; });
  let current = true;
  const storage = fakeStorage();
  const { base, calls } = deps({
    storage,
    readback: () => pendingReadback,
    isWorkspaceCurrent: () => current,
  });
  const p = createPurchaseOrderSubmitter(base).submit(INPUT);
  current = false;
  resolveReadback(CREATED);
  const out = await p;
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "workspace_changed");
  assert.equal(calls.create, 1, "the POST already happened exactly once");
  // The attempt belonged to the workspace that created it and is settled there.
  assert.equal(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), null);
});

test("finding 3: A→B→A is still a switch — the stale answer cannot claim success", async () => {
  let resolveCreate: (r: PoRecord) => void = () => {};
  const pending = new Promise<PoRecord>((res) => { resolveCreate = res; });
  let current = true;
  let epoch = 1;
  const storage = fakeStorage();
  const { base } = deps({
    storage,
    create: () => pending,
    isWorkspaceCurrent: () => current,
    workspaceEpoch: () => epoch,
  });
  const p = createPurchaseOrderSubmitter(base).submit(INPUT);
  // Workspace switches A → B → A while the POST is in flight.
  current = false; epoch = 2;
  current = true; epoch = 3;
  resolveCreate(CREATED);
  const out = await p;
  assert.equal(out.kind, "blocked");
  if (out.kind === "blocked") assert.equal(out.reason, "workspace_changed");
  assert.equal(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), null);
});
