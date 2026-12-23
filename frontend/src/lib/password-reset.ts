/**
 * Password rules shown by the approved reset frames (`9e7c9318`, `a8760b11`).
 *
 * `enforced` marks the only rule the backend applies
 * (`backend/app/routers/auth_v2.py::reset_password` rejects < 8 characters).
 * The other two are the strength guidance the approved frame draws; they are
 * advisory, so a passphrase that satisfies the backend is never blocked here.
 */

export interface PasswordRule {
  id: string;
  label: string;
  test: (password: string) => boolean;
  enforced: boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
  { id: "length", label: "At least 8 characters", test: (value) => value.length >= 8, enforced: true },
  { id: "uppercase", label: "One uppercase letter", test: (value) => /[A-Z]/.test(value), enforced: false },
  { id: "symbol", label: "One number or symbol", test: (value) => /[^A-Za-z]/.test(value), enforced: false },
];

/** Per-rule pass state, in the order the approved frame lists them. */
export function evaluatePassword(password: string): Array<PasswordRule & { met: boolean }> {
  return PASSWORD_RULES.map((rule) => ({ ...rule, met: rule.test(password) }));
}

export interface PasswordFieldErrors {
  password?: string;
  confirm?: string;
}

/**
 * Field errors for the approved frames: `a8760b11` draws both fields invalid,
 * `51997d90` draws the mismatch on the confirm field only. Only the
 * backend-enforced length rule blocks submission.
 */
export function passwordFieldErrors(password: string, confirm: string): PasswordFieldErrors {
  const errors: PasswordFieldErrors = {};
  if (password.length < 8) {
    errors.password = "Password must be at least 8 characters.";
  }
  if (!confirm) {
    errors.confirm = "Please confirm your new password.";
  } else if (password !== confirm) {
    errors.confirm = "Passwords do not match. Please try again.";
  }
  return errors;
}

/**
 * Classify a failed reset call into the approved outcome state.
 *
 * The backend has no structured error code here, so the status and message are
 * the only authority. The one-shot recovery token cannot be replayed safely
 * after an ambiguous answer: a 4xx refusal means the server rejected the request
 * and nothing changed (a corrected retry is safe), while no answer, a timeout or
 * a 5xx may already have applied the new password (`uncertain` — terminal, no
 * blind retry).
 */
export type ResetFailureState = "expired" | "invalid" | "password" | "revocation" | "retry" | "uncertain";

export function resetFailureState(status: number | undefined, message: string): ResetFailureState {
  const text = message.toLowerCase();
  // 503 after a completed change: the password IS updated and the reset token is
  // spent. Retrying would be a blind second reset, so it is its own terminal state.
  if (status === 503 && /could not revoke|revoke existing sessions/.test(text)) return "revocation";
  if (status === 401 || status === 403) {
    return /expir/.test(text) ? "expired" : "invalid";
  }
  if (/at least 8 characters/.test(text)) return "password";
  // A definitive refusal answered by the server: the request was rejected and the
  // password did not change, so a corrected retry is safe. A request timeout is
  // not definitive — the server may still have applied it.
  const definitiveRefusal = status !== undefined && status >= 400 && status < 500 && status !== 408;
  if (definitiveRefusal) {
    if (/expired/.test(text)) return "expired";
    if (/invalid|already been used|request a new link/.test(text)) return "invalid";
    return "retry";
  }
  return "uncertain";
}
