import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CONNECTION_STATE_SUPPORTED,
  INTEGRATION_ACTION_POLICY,
  INTEGRATION_PROVIDERS,
  PROVIDER_LABEL,
  readConnections,
  supportsSupplierSync,
  unsupportedStateNote,
  unsupportedStates,
} from "./integrationsView.ts";

test("every provider appears once, connected or not", () => {
  const readings = readConnections([]);
  assert.deepEqual(readings.map((r) => r.provider), [...INTEGRATION_PROVIDERS]);
  for (const reading of readings) {
    assert.equal(reading.state, "unavailable", "an absent connection row is not connected");
    assert.equal(reading.accountName, null);
    assert.equal(reading.connectionId, null);
  }
});

test("connected and disconnected come from the active flag, not from a guess", () => {
  const readings = readConnections([
    { id: "int-1", provider: "quickbooks", is_active: true, account_name: " Northwind Books " },
    { id: "int-2", provider: "xero", is_active: false, account_name: "Northwind Xero" },
    { id: "int-3", provider: "sage", is_active: null },
  ]);
  const byProvider = Object.fromEntries(readings.map((r) => [r.provider, r]));
  assert.equal(byProvider.quickbooks.state, "connected");
  assert.equal(byProvider.quickbooks.accountName, "Northwind Books");
  assert.equal(byProvider.quickbooks.connectionId, "int-1");
  assert.equal(byProvider.xero.state, "disconnected");
  assert.equal(byProvider.sage.state, "unavailable", "a missing flag is not read as connected");
  assert.equal(byProvider.sage.stateLabel, "Not connected");
});

test("no reading ever claims a live provider read", () => {
  const readings = readConnections([{ id: "int-1", provider: "quickbooks", is_active: true }]);
  for (const reading of readings) assert.equal(reading.liveProvider, false);
  assert.equal(INTEGRATION_ACTION_POLICY.liveProviderCalls, false);
  assert.equal(INTEGRATION_ACTION_POLICY.purchases, false);
  assert.equal(INTEGRATION_ACTION_POLICY.automaticSync, false);
});

test("expired, pending and failed cannot be established from the contract", () => {
  for (const state of ["expired", "pending", "failed"] as const) {
    assert.equal(CONNECTION_STATE_SUPPORTED[state], false);
    assert.match(unsupportedStateNote(state), /not reported by the connections service/i);
  }
  for (const state of ["connected", "disconnected", "unavailable"] as const) {
    assert.equal(CONNECTION_STATE_SUPPORTED[state], true);
    assert.equal(unsupportedStateNote(state), "");
  }
  assert.deepEqual(unsupportedStates().sort(), ["expired", "failed", "pending"]);
});

test("a malformed connections payload yields unavailable rows rather than a crash", () => {
  assert.equal(readConnections(null).length, 3);
  assert.equal(readConnections(undefined).length, 3);
  const readings = readConnections([null as never, { provider: "quickbooks", is_active: true }]);
  assert.equal(readings.find((r) => r.provider === "quickbooks")!.state, "connected");
  assert.equal(readings.find((r) => r.provider === "xero")!.state, "unavailable");
});

test("each provider has a label and supplier sync is a explicit supported action", () => {
  for (const provider of INTEGRATION_PROVIDERS) {
    assert.ok(PROVIDER_LABEL[provider], `${provider} has a label`);
    assert.equal(supportsSupplierSync(provider), true);
  }
  assert.equal(supportsSupplierSync("netsuite" as never), false);
});
