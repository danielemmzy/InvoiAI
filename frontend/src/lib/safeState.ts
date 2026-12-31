/**
 * Shared policy for browser-persisted screen state.
 *
 * Drafts, selections, filters and return locations are kept in the browser so a
 * refresh, a navigation or an MFA round trip does not lose the operator's place.
 * That convenience is only safe when the record is restored for exactly the
 * person and the workspace that wrote it, when it does not outlive the session
 * it belongs to, and when it never carries a credential.
 *
 * The rules here are deliberately small and total:
 *
 *   - a record is bound to the workspace and the user that wrote it (the
 *     callers check that themselves; see approvalAttempt.ts);
 *   - a record that has not been touched for longer than the idle window is
 *     stale and is not restored, so a long-abandoned screen never reopens its
 *     state by itself;
 *   - nothing that looks like a credential — a password, a one-time code, a
 *     token, a secret, a permission — is ever written;
 *   - an unresolved financial attempt is NOT covered by this policy. Those
 *     records never expire and never unlock on their own: they are settled only
 *     by an authoritative readback of the exact step (see approvalAttempt.ts).
 */

export interface SafeStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** How long an untouched, non-financial UI record may be restored for. */
export const SAFE_STATE_IDLE_MS = 30 * 60 * 1000;

/** Field names that must never be persisted, whatever their value. */
const FORBIDDEN_KEYS = [
  "password",
  "passwd",
  "otp",
  "totp",
  "oneTimeCode",
  "onetimecode",
  "secret",
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "authorization",
  "permission",
  "permissions",
  "credential",
  "cookie",
  "apiKey",
  "api_key",
];

/** True when a value carries a key that must never reach browser storage. */
export function containsForbiddenKey(value: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenKey(item, depth + 1));
  }
  if (!value || typeof value !== "object") return false;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.includes(key)) return true;
    if (typeof entry === "object" && entry !== null && containsForbiddenKey(entry, depth + 1)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a persisted UI record is still fresh enough to restore. A record with
 * no usable stamp, or one that has sat untouched past the idle window, is not
 * restored — the screen opens on its own live state instead.
 */
export function safeStateFresh(options: {
  at?: unknown;
  now?: number;
  idleMs?: number;
}): boolean {
  const { at, now, idleMs } = options;
  if (typeof now !== "number") return true;
  const window = typeof idleMs === "number" && idleMs > 0 ? idleMs : SAFE_STATE_IDLE_MS;
  if (typeof at !== "number" || !Number.isFinite(at)) return false;
  if (now - at > window) return false;
  if (at - now > 5 * 60 * 1000) return false; // a stamp from the future is not trusted
  return true;
}
