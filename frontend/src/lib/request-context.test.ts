import assert from "node:assert/strict";
import test from "node:test";

import {
  isRequestContextCurrent,
  readSessionEpoch,
  advanceSessionEpoch,
} from "./request-context.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

test("advancing the session epoch invalidates requests from the prior login", () => {
  const storage = memoryStorage();
  const beforeLogin = readSessionEpoch(storage);

  advanceSessionEpoch(storage);

  assert.equal(isRequestContextCurrent({ sessionEpoch: beforeLogin, workspaceId: null }, storage, null), false);
});

test("workspace switches invalidate responses captured for the previous workspace", () => {
  const storage = memoryStorage();

  assert.equal(isRequestContextCurrent({ sessionEpoch: "0", workspaceId: "workspace-a" }, storage, "workspace-b"), false);
});

test("requests from the active session and workspace remain current", () => {
  const storage = memoryStorage({ "invoiai:session-epoch": "4" });

  assert.equal(isRequestContextCurrent({ sessionEpoch: "4", workspaceId: "workspace-a" }, storage, "workspace-a"), true);
});
