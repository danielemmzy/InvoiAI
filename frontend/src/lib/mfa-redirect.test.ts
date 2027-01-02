import assert from "node:assert/strict";
import test from "node:test";

import { mfaRedirectFor, mfaReturnTarget } from "./mfa-redirect.ts";

test("maps only server MFA guard responses to the setup or step-up screen", () => {
  assert.equal(mfaRedirectFor({ code: "MFA_ENROLLMENT_REQUIRED" }), "/mfa?mode=enroll");
  assert.equal(mfaRedirectFor({ code: "MFA_STEP_UP_REQUIRED" }), "/mfa?step_up=1");
  assert.equal(mfaRedirectFor({ code: "EMAIL_VERIFICATION_REQUIRED" }), null);
  assert.equal(mfaRedirectFor("MFA_STEP_UP_REQUIRED"), null);
});

test("the return path and redirect are taken while that screen is still the one on screen", () => {
  const target = mfaReturnTarget({
    redirect: "/mfa?step_up=1",
    contextCurrent: true,
    origin: "/dashboard/approvals?approvalStep=step-1",
    current: "/dashboard/approvals?approvalStep=step-1",
  });
  assert.deepEqual(target, {
    redirect: "/mfa?step_up=1",
    returnTo: "/dashboard/approvals?approvalStep=step-1",
  });
});

test("a settlement wait that outlives the screen does not write a return path or redirect", () => {
  const origin = "/dashboard/approvals?approvalStep=step-1";
  const base = {
    redirect: "/mfa?step_up=1",
    contextCurrent: true,
    origin,
    current: origin,
  };

  // The session ended, or the workspace changed, while the write was settling.
  assert.equal(mfaReturnTarget({ ...base, contextCurrent: false }), null);
  // The operator navigated to another screen in the meantime.
  assert.equal(mfaReturnTarget({ ...base, current: "/dashboard/invoices" }), null);
  // The screen is already the MFA screen: no second navigation, no return path.
  assert.equal(mfaReturnTarget({ ...base, origin: "/mfa?step_up=1", current: "/mfa?step_up=1" }), null);
  // A refusal that asks for no redirect leaves the screen alone.
  assert.equal(mfaReturnTarget({ ...base, redirect: null }), null);
});
