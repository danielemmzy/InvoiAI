/**
 * Preview identity.
 *
 * An authorized source preview is asynchronous: the signed URL is fetched, the bytes
 * are validated, and only then is a blob URL handed to the viewer. Between leaving
 * and arriving, the user can switch workspace, open another invoice, or retry. A read
 * that is no longer the current one must not be able to write its answer into the
 * screen, whatever its bytes are.
 *
 * So every read carries an identity — workspace, document, source URL, attempt and
 * revision — and an answer is only shown when its identity is still the current one.
 * This module holds that rule with no React and no network, so it can be tested
 * directly.
 */

export interface PreviewIdentityInput {
  /** Workspace that owns the document. A preview never crosses tenants. */
  workspaceId: string | null | undefined;
  /** Document the preview is for. */
  documentId: string | null | undefined;
  /** Signed source URL, as returned by the document record. */
  url: string | null | undefined;
  /** Retry counter: bumping it supersedes every earlier read. */
  attempt?: number | null;
  /** Document-record revision: a refetched record supersedes earlier reads. */
  revision?: number | null;
}

export interface PreviewIdentity {
  workspaceId: string;
  documentId: string;
  url: string;
  attempt: number;
  revision: number;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function counter(value: unknown): number {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

/**
 * The identity of one preview read, or `null` when it cannot be bound.
 *
 * A preview with no workspace, no document or no source URL has no identity, so it is
 * never read and never displayed: the caller shows the honest `absent` state instead.
 */
export function previewIdentity(input: PreviewIdentityInput): PreviewIdentity | null {
  const workspaceId = text(input.workspaceId);
  const documentId = text(input.documentId);
  const url = text(input.url);
  if (!workspaceId || !documentId || !url) return null;
  return {
    workspaceId,
    documentId,
    url,
    attempt: counter(input.attempt),
    revision: counter(input.revision),
  };
}

/** Stable string key for a bound identity. Two different identities never collide. */
export function previewKey(identity: PreviewIdentity | null): string {
  if (!identity) return "";
  return [identity.workspaceId, identity.documentId, identity.url, identity.attempt, identity.revision].join("\u0000");
}

/**
 * May an answer read under `resultKey` be shown while the current identity is
 * `currentKey`? Only when the two are identical — a late answer for another
 * workspace, another document, another URL or a superseded attempt is discarded.
 */
export function isPreviewCurrent(resultKey: string, currentKey: string): boolean {
  return Boolean(currentKey) && resultKey === currentKey;
}

/** Should this identity be read at all? */
export function previewIsBound(identity: PreviewIdentity | null): boolean {
  return identity !== null;
}
