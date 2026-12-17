import assert from "node:assert/strict";
import test from "node:test";

const implementation = await import("./product-analytics-availability.ts").catch(() => ({}));

test("availability is absent until an authenticated server read affirms the current workspace", async () => {
  assert.equal(typeof implementation.createAvailabilityController, "function", "availability controller is not implemented");
  const controller = implementation.createAvailabilityController(async () => ({ available: true }));
  assert.deepEqual(controller.snapshot(), { available: false });
  await controller.setContext({ actorId: "synthetic-user", workspaceId: "synthetic-org", authenticated: true });
  assert.deepEqual(controller.snapshot(), { available: true });
  await controller.setContext(null);
  assert.deepEqual(controller.snapshot(), { available: false });
});

test("switch and logout abort reads and cannot be undone by stale completions", async () => {
  const pending = [];
  const controller = implementation.createAvailabilityController((context, signal) =>
    new Promise((resolve) => pending.push({ context, signal, resolve })));
  const first = controller.setContext({ actorId: "user-a", workspaceId: "org-a", authenticated: true });
  const second = controller.setContext({ actorId: "user-a", workspaceId: "org-b", authenticated: true });
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve({ available: false });
  await second;
  pending[0].resolve({ available: true });
  await first;
  assert.deepEqual(controller.snapshot(), { available: false });
  const third = controller.setContext({ actorId: "user-a", workspaceId: "org-b", authenticated: true });
  await controller.setContext(null);
  assert.equal(pending[2].signal.aborted, true);
  pending[2].resolve({ available: true });
  await third;
  assert.deepEqual(controller.snapshot(), { available: false });
});

test("existing Zustand-shaped store binding clears on actor, workspace and logout; disposal unsubscribes", async () => {
  assert.equal(typeof implementation.bindCustomerAnalyticsAvailability, "function", "store binding is not implemented");
  let state = { user: { id: "user-a" }, activeWorkspace: { id: "org-a" }, isAuthenticated: true };
  const listeners = new Set();
  const store = { getState: () => state, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const pending = [];
  const binding = implementation.bindCustomerAnalyticsAvailability(store, (context, signal) =>
    new Promise((resolve) => pending.push({ context, signal, resolve })));
  assert.equal(pending.length, 1);
  pending[0].resolve({ available: true });
  await Promise.resolve();
  assert.equal(binding.snapshot().available, true);
  state = { ...state, activeWorkspace: { id: "org-b" } };
  listeners.forEach((listener) => listener(state));
  assert.equal(binding.snapshot().available, false);
  assert.equal(pending[1].context.workspaceId, "org-b");
  state = { ...state, user: { id: "user-b" } };
  listeners.forEach((listener) => listener(state));
  assert.equal(pending[1].signal.aborted, true);
  state = { ...state, isAuthenticated: false };
  listeners.forEach((listener) => listener(state));
  assert.equal(pending[2].signal.aborted, true);
  assert.equal(binding.snapshot().available, false);
  state = { ...state, isAuthenticated: true };
  listeners.forEach((listener) => listener(state));
  binding.dispose();
  assert.equal(listeners.size, 0);
  assert.equal(pending[3].signal.aborted, true);
  binding.refresh();
  assert.equal(pending.length, 4, "disposed bindings cannot read again");
});

test("explicit refresh drops prior availability before the server can deny it", async () => {
  const state = { user: { id: "user-a" }, activeWorkspace: { id: "org-a" }, isAuthenticated: true };
  const store = { getState: () => state, subscribe: () => () => {} };
  const pending = [];
  const binding = implementation.bindCustomerAnalyticsAvailability(store, () => new Promise((resolve) => pending.push(resolve)));
  pending[0]({ available: true });
  await Promise.resolve();
  assert.equal(binding.snapshot().available, true);
  assert.equal(typeof binding.refresh, "function", "refresh is not implemented");
  binding.refresh();
  assert.equal(binding.snapshot().available, false);
  pending[1]({ available: false });
  await Promise.resolve();
  assert.equal(binding.snapshot().available, false);
  binding.dispose();
});

for (const value of [null, {}, { available: "true" }, { enabled: true }, { available: 1 }, { available: false }]) {
  test(`non-affirmative server response stays unavailable: ${JSON.stringify(value)}`, async () => {
    const controller = implementation.createAvailabilityController(async () => value);
    await controller.setContext({ actorId: "user-a", workspaceId: "org-a", authenticated: true });
    assert.equal(controller.snapshot().available, false);
  });
}

test("errors and unauthenticated context are contained without telemetry", async () => {
  let calls = 0;
  const controller = implementation.createAvailabilityController(async () => { calls++; throw Error("synthetic-sensitive-error"); });
  await controller.setContext({ actorId: "user-a", workspaceId: "org-a", authenticated: false });
  assert.equal(calls, 0);
  await controller.setContext({ actorId: "user-a", workspaceId: "org-a", authenticated: true });
  assert.equal(calls, 1);
  assert.deepEqual(controller.snapshot(), { available: false });
  assert.deepEqual(Object.keys(controller).sort(), ["setContext", "snapshot"]);
});
