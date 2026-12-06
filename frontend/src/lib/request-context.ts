export const SESSION_EPOCH_KEY = "invoiai:session-epoch";

export interface SessionStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RequestContext {
  sessionEpoch: string;
  workspaceId: string | null;
}

export function readSessionEpoch(storage: SessionStorageAdapter): string {
  return storage.getItem(SESSION_EPOCH_KEY) ?? "0";
}

export function advanceSessionEpoch(storage: SessionStorageAdapter): string {
  const parsed = Number.parseInt(readSessionEpoch(storage), 10);
  const next = String(Number.isSafeInteger(parsed) && parsed >= 0 ? parsed + 1 : 1);
  storage.setItem(SESSION_EPOCH_KEY, next);
  return next;
}

export function isRequestContextCurrent(
  requestContext: RequestContext,
  storage: SessionStorageAdapter,
  currentWorkspaceId: string | null,
): boolean {
  return (
    requestContext.sessionEpoch === readSessionEpoch(storage) &&
    requestContext.workspaceId === currentWorkspaceId
  );
}
