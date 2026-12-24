import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyCreateError,
  createPurchaseOrderSubmitter,
  lineItemsConfirm,
  lookupConfirmsAttempt,
  lookupRegisterForAttempt,
  payloadConfirms,
  readbackConfirms,
  type PoCreateInput,
  type PoRecord,
} from "./purchaseOrderCreateFlow.ts";
import {
  readPurchaseOrderAttempt,
  type PendingPurchaseOrderAttempt,
  type StorageLike,
} from "./purchaseOrderAttemptStore.ts";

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
  // Nothing verified the record in this workspace, so the originating attempt is
  // preserved as unresolved rather than settled.
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), "the unresolved attempt must survive the switch");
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
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), "an A->B->A round trip must not settle the attempt");
});

// ---------------------------------------------------------------------------
// Kevin's 24 December review — remaining PO confirmation findings.
// Each of these fails against 5d2dad1.
// ---------------------------------------------------------------------------

const ATTEMPT: PendingPurchaseOrderAttempt = {
  id: "attempt-1",
  workspaceId: "ws-1",
  poNumber: "PO-1042",
  request: { ...INPUT },
  createdAt: "2026-12-24T00:00:00.000Z",
};
const ROW: PoRecord = { id: "po-1", po_number: "PO-1042", vendor_id: "vendor-1", amount: 1250.5, currency: "GBP" };

test("finding A: the same PO number with two candidate rows is ambiguous, never resolved", () => {
  // Two records share the PO number and supplier — the register cannot say which one
  // this attempt created, so the first matching row must not be accepted.
  const rows = [ROW, { ...ROW, id: "po-2", amount: 1250.5 }];
  assert.equal(lookupConfirmsAttempt(ATTEMPT, rows), null);
  const verdict = lookupRegisterForAttempt(ATTEMPT, rows);
  assert.equal(verdict.kind, "ambiguous");
  if (verdict.kind === "ambiguous") assert.equal(verdict.candidates.length, 2);
});

test("finding A: a matching supplier with a mismatched submitted amount is not a confirmation", () => {
  // Same supplier, same PO number, different money: this is a different commitment.
  const rows = [{ ...ROW, amount: 9999 }];
  assert.equal(lookupConfirmsAttempt(ATTEMPT, rows), null);
  assert.equal(lookupRegisterForAttempt(ATTEMPT, rows).kind, "mismatch");
});

test("finding A: a matching row with a different currency is not a confirmation", () => {
  assert.equal(lookupConfirmsAttempt(ATTEMPT, [{ ...ROW, currency: "USD" }]), null);
  assert.equal(lookupConfirmsAttempt(ATTEMPT, [{ ...ROW, currency: null }]), null);
});

test("finding A: a different supplier on the same PO number is not a confirmation", () => {
  assert.equal(lookupConfirmsAttempt(ATTEMPT, [{ ...ROW, vendor_id: "vendor-9" }]), null);
  assert.equal(lookupRegisterForAttempt(ATTEMPT, [{ ...ROW, vendor_id: "vendor-9" }]).kind, "no_match");
});

test("finding A: a single exact match still resolves the attempt", () => {
  const verdict = lookupRegisterForAttempt(ATTEMPT, [ROW]);
  assert.equal(verdict.kind, "confirmed");
  if (verdict.kind === "confirmed") assert.equal(verdict.record.id, "po-1");
});

test("finding B: a record and its readback that agree with each other but contradict the submitted payload", async () => {
  // created and readback both say 9999: they confirm each other, but not what was sent.
  const wrong = { ...CREATED, amount: 9999 };
  const { base, calls } = deps({
    create: async () => { calls.create += 1; return wrong; },
    readback: async () => { calls.readback += 1; return wrong; },
  });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "unresolved", "agreement between two wrong records proves nothing");
  assert.equal(calls.create, 1, "the POST happened once and is never repeated");
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", base.storage), "the attempt stays unresolved");
});

test("finding B: a returned record with the wrong supplier is not a confirmation", async () => {
  const wrong = { ...CREATED, vendor_id: "vendor-2" };
  const { base, calls } = deps({
    create: async () => { calls.create += 1; return wrong; },
    readback: async () => { calls.readback += 1; return wrong; },
  });
  const out = await createPurchaseOrderSubmitter(base).submit(INPUT);
  assert.equal(out.kind, "unresolved");
  assert.equal(calls.create, 1);
});

test("finding B: submitted line evidence must match the returned lines exactly", () => {
  const withLines = {
    ...ATTEMPT,
    request: { ...INPUT, line_items: [{ description: "Widgets", quantity: 10, unit_price: 125.05, amount: 1250.5 }] },
  };
  assert.equal(payloadConfirms(withLines, { ...ROW, lines: [{ description: "Widgets", quantity: 10, unit_price: 125.05, amount: 1250.5 }] }), true);
  assert.equal(payloadConfirms(withLines, { ...ROW, lines: [{ description: "Widgets", quantity: 11, unit_price: 125.05, amount: 1250.5 }] }), false);
  assert.equal(payloadConfirms(withLines, { ...ROW, lines: [] }), false, "empty lines are missing evidence");
  assert.equal(payloadConfirms(withLines, { ...ROW }), false, "no lines at all is not a match");
  assert.equal(lineItemsConfirm(undefined, []), true, "no submitted lines means nothing to compare");
});

test("finding C: a workspace switch never clears the unresolved originating attempt", async () => {
  let resolveReadback: (r: PoRecord) => void = () => {};
  const pendingReadback = new Promise<PoRecord>((res) => { resolveReadback = res; });
  let current = true;
  const storage = fakeStorage();
  const { base } = deps({ storage, readback: () => pendingReadback, isWorkspaceCurrent: () => current });
  const submitter = createPurchaseOrderSubmitter(base);
  const p = submitter.submit(INPUT);
  current = false;
  resolveReadback(CREATED);
  await p;
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage));
  // The claim is still on record, so a later attempt cannot create it a second time.
  assert.equal(submitter.pending("PO-1042")?.id, "attempt-1");
});

test("finding D: a register lookup that resolves after a workspace switch settles nothing", async () => {
  const storage = fakeStorage();
  let epoch = 1;
  let current = true;
  let resolveList: (rows: PoRecord[]) => void = () => {};
  const pendingList = new Promise<PoRecord[]>((res) => { resolveList = res; });
  const { base, calls } = deps({
    storage,
    listRegister: () => pendingList,
    isWorkspaceCurrent: () => current,
    workspaceEpoch: () => epoch,
  });
  const submitter = createPurchaseOrderSubmitter(base);
  // Seed an unresolved attempt from a lost response.
  await createPurchaseOrderSubmitter({ ...base, create: async () => { throw new Error("network"); } }).submit(INPUT);

  const recoverPromise = submitter.recover("PO-1042");
  current = false; epoch = 2;
  resolveList([ROW]);
  const outcome = await recoverPromise;
  assert.equal(outcome.kind, "workspace_changed");
  assert.equal(calls.create, 0, "recovery never creates");
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), "the attempt stays unresolved");
});

test("finding D: a stale lookup across A→B→A is also refused", async () => {
  const storage = fakeStorage();
  let epoch = 1;
  let current = true;
  let resolveList: (rows: PoRecord[]) => void = () => {};
  const pendingList = new Promise<PoRecord[]>((res) => { resolveList = res; });
  const { base } = deps({ storage, listRegister: () => pendingList, isWorkspaceCurrent: () => current, workspaceEpoch: () => epoch });
  const submitter = createPurchaseOrderSubmitter(base);
  await createPurchaseOrderSubmitter({ ...base, create: async () => { throw new Error("network"); } }).submit(INPUT);

  const recoverPromise = submitter.recover("PO-1042");
  current = false; epoch = 2;
  current = true; epoch = 3;
  resolveList([ROW]);
  const outcome = await recoverPromise;
  assert.equal(outcome.kind, "workspace_changed");
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage));
});

test("finding D: an ambiguous register answer leaves the attempt unresolved", async () => {
  const storage = fakeStorage();
  const { base, calls } = deps({
    storage,
    listRegister: async () => [ROW, { ...ROW, id: "po-2" }],
  });
  const submitter = createPurchaseOrderSubmitter(base);
  await createPurchaseOrderSubmitter({ ...base, create: async () => { throw new Error("network"); } }).submit(INPUT);
  const outcome = await submitter.recover("PO-1042");
  assert.equal(outcome.kind, "unresolved");
  if (outcome.kind === "unresolved") assert.equal(outcome.verdict, "ambiguous");
  assert.equal(calls.create, 0);
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage));
});

test("finding D: an exact single register match settles the attempt and never creates", async () => {
  const storage = fakeStorage();
  const { base, calls } = deps({ storage, listRegister: async () => [ROW] });
  const submitter = createPurchaseOrderSubmitter(base);
  await createPurchaseOrderSubmitter({ ...base, create: async () => { throw new Error("network"); } }).submit(INPUT);
  const outcome = await submitter.recover("PO-1042");
  assert.equal(outcome.kind, "confirmed");
  assert.equal(calls.create, 0, "recovery is read-only");
  assert.equal(readPurchaseOrderAttempt("ws-1", "PO-1042", storage), null);
});

test("finding D: a failed register read keeps the attempt unresolved and dispatches nothing", async () => {
  const storage = fakeStorage();
  const { base, calls } = deps({ storage, listRegister: async () => { throw new Error("502"); } });
  const submitter = createPurchaseOrderSubmitter(base);
  await createPurchaseOrderSubmitter({ ...base, create: async () => { throw new Error("network"); } }).submit(INPUT);
  const outcome = await submitter.recover("PO-1042");
  assert.equal(outcome.kind, "unresolved");
  if (outcome.kind === "unresolved") assert.equal(outcome.verdict, "read_failed");
  assert.equal(calls.create, 0);
  assert.ok(readPurchaseOrderAttempt("ws-1", "PO-1042", storage));
});

test("finding D: an unreadable attempt store refuses recovery", async () => {
  const storage = fakeStorage({ [ATTEMPT_KEY]: "{not json" });
  const submitter = createPurchaseOrderSubmitter(deps({ storage, listRegister: async () => [ROW] }).base);
  assert.equal((await submitter.recover("PO-1042")).kind, "store_unreadable");
});

test("uncertain outcomes never cause another purchase-order creation", async () => {
  let creates = 0;
  const storage = fakeStorage();
  const { base } = deps({
    storage,
    create: async () => { creates += 1; throw Object.assign(new Error("lost"), { response: { status: 503 } }); },
    listRegister: async () => [],
  });
  const submitter = createPurchaseOrderSubmitter(base);
  const first = await submitter.submit(INPUT);
  assert.equal(first.kind, "unresolved");
  // Recovery says nothing matched: still unresolved, still no second create.
  const recovery = await submitter.recover("PO-1042");
  assert.equal(recovery.kind, "unresolved");
  const second = await submitter.submit(INPUT);
  assert.equal(second.kind, "blocked");
  assert.equal(creates, 1, "one submission, one POST — never two");
});
