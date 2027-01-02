/** Where a session-scoped return path is kept across an MFA challenge. */
export const MFA_RETURN_KEY = "invoiai:mfa-return-to";

export function mfaRedirectFor(detail: unknown): string | null {
  if (!detail || typeof detail !== "object" || !("code" in detail)) return null;
  const code = (detail as { code?: unknown }).code;
  if (code === "MFA_ENROLLMENT_REQUIRED") return "/mfa?mode=enroll";
  if (code === "MFA_STEP_UP_REQUIRED") return "/mfa?step_up=1";
  return null;
}

/**
 * Whether the MFA return path may still be written and followed.
 *
 * The redirect waits for the decision request this refusal just settled to
 * record its outcome locally. That wait is bounded but not instant, and the
 * screen can move under it: the session can end, the workspace can change, the
 * operator can navigate. A return path written after that would send them back
 * to a screen they are no longer on, under a session that is no longer theirs.
 *
 * So the return path and the redirect are taken only while all three still
 * hold: the request context the refusal was raised in, the exact route, and a
 * screen that is not already the MFA screen. `null` means: leave the screen
 * alone.
 */
export function mfaReturnTarget(guard: {
  /** The redirect this refusal asks for, or null when it is not an MFA refusal. */
  redirect: string | null;
  /** Whether the session and workspace the refusal was raised in are current. */
  contextCurrent: boolean;
  /** The location on screen now: path plus query plus hash. */
  current: string;
  /** The location the refused request was made on. */
  origin: string;
}): { redirect: string; returnTo: string } | null {
  if (!guard.redirect) return null;
  if (!guard.contextCurrent) return null;
  if (guard.origin !== guard.current) return null;
  if (guard.current.startsWith("/mfa")) return null;
  return { redirect: guard.redirect, returnTo: guard.origin };
}
