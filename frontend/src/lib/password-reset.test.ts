import assert from "node:assert/strict";
import test from "node:test";

import { PASSWORD_RULES, evaluatePassword, passwordFieldErrors, resetFailureState } from "./password-reset.ts";

test("evaluatePassword reports each approved rule in order", () => {
  const rules = evaluatePassword("Abcdef1!");
  assert.deepEqual(
    rules.map((rule) => [rule.id, rule.met]),
    [
      ["length", true],
      ["uppercase", true],
      ["symbol", true],
    ],
  );
});

test("evaluatePassword keeps advisory rules visual only", () => {
  const rules = evaluatePassword("lowercase");
  const uppercase = rules.find((rule) => rule.id === "uppercase");
  assert.equal(uppercase?.met, false);
  assert.equal(uppercase?.enforced, false);
});

test("only the backend-enforced length rule blocks submission", () => {
  // A passphrase the backend accepts must not be blocked by the advisory rules.
  assert.deepEqual(passwordFieldErrors("correct horse battery", "correct horse battery"), {});
  assert.deepEqual(passwordFieldErrors("short", "short"), {
    password: "Password must be at least 8 characters.",
  });
});

test("mismatched passwords report the confirm field", () => {
  assert.deepEqual(passwordFieldErrors("Abcdefgh1", "Abcdefgh2"), {
    confirm: "Passwords do not match. Please try again.",
  });
});

test("empty confirmation is reported on its own field", () => {
  assert.deepEqual(passwordFieldErrors("pass12", ""), {
    password: "Password must be at least 8 characters.",
    confirm: "Please confirm your new password.",
  });
});

test("PASSWORD_RULES has exactly one enforced rule", () => {
  assert.equal(PASSWORD_RULES.filter((rule) => rule.enforced).length, 1);
});

test("resetFailureState maps status and message to the approved outcome", () => {
  assert.equal(resetFailureState(401, "Token expired"), "expired");
  assert.equal(resetFailureState(403, "Not allowed"), "invalid");
  assert.equal(resetFailureState(400, "Password must be at least 8 characters"), "password");
  assert.equal(resetFailureState(400, "This reset link is invalid or has already been used."), "invalid");
});

test("a definitive 4xx refusal is safe to retry; an ambiguous failure is not", () => {
  // The server answered and refused the request: nothing was applied, so a corrected
  // retry with the same one-shot token is safe.
  assert.equal(resetFailureState(400, "Unable to reset password. Please check your connection and try again."), "retry");
  assert.equal(resetFailureState(429, "Too many requests"), "retry");
  // No answer, a timeout or a 5xx may have applied the change: never a blind replay.
  assert.equal(resetFailureState(503, "Service unavailable"), "uncertain");
  assert.equal(resetFailureState(500, "Internal server error"), "uncertain");
  assert.equal(resetFailureState(408, "Request timeout"), "uncertain");
  assert.equal(resetFailureState(undefined, "Network Error"), "uncertain");
});

test("a completed change with failed session revocation is not a retryable reset", () => {
  const message = "Your password changed, but we could not revoke existing sessions. Please contact support.";
  assert.equal(resetFailureState(503, message), "revocation");
  // A plain 503 is an ambiguous completion, not a safe retry.
  assert.equal(resetFailureState(503, "Unable to reset password. Please check your connection."), "uncertain");
});
