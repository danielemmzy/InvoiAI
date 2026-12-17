/** Dependency-ready customer patch v1. No SDK, browser events, identity storage or consent mutations. */
export type AnalyticsContext = Readonly<{
  actorId: string;
  workspaceId: string;
  authenticated: boolean;
}>;
export type Availability = Readonly<{ available: boolean }>;
/** Reader MUST use the customer authenticated BFF, no-store, server-resolved membership/consent.
 * The pinned backend has no such endpoint. Do not substitute staff status or local settings.
 */
export type AvailabilityReader = (context: AnalyticsContext, signal: AbortSignal) => Promise<unknown>;

export function createAvailabilityController(read: AvailabilityReader) {
  let state: Availability = Object.freeze({ available: false });
  let generation = 0;
  let pending: AbortController | null = null;
  return {
    snapshot: (): Availability => state,
    async setContext(context: AnalyticsContext | null): Promise<void> {
      const current = ++generation;
      pending?.abort();
      pending = null;
      state = Object.freeze({ available: false });
      if (!context?.authenticated || !context.actorId || !context.workspaceId) return;
      const request = new AbortController();
      pending = request;
      try {
        const result = await read(context, request.signal);
        if (current === generation && !request.signal.aborted
            && result && typeof result === "object" && "available" in result && result.available === true) {
          state = Object.freeze({ available: true });
        }
      } catch { /* Availability cannot break a customer workflow. */ }
      finally { if (pending === request) pending = null; }
    },
  };
}

type CustomerState = {
  user: { id: string } | null;
  activeWorkspace: { id: string } | null;
  isAuthenticated: boolean;
};
type CustomerStore = {
  getState(): CustomerState;
  subscribe(listener: (state: CustomerState) => void): () => void;
};

/** Compatible with the existing useAppStore vanilla subscription API. No auth/store edits needed.
 * Start in a customer-owned mount after the authenticated reader exists; dispose at unmount.
 */
export function bindCustomerAnalyticsAvailability(store: CustomerStore, read: AvailabilityReader) {
  const controller = createAvailabilityController(read);
  let previous: string | null = null;
  let disposed = false;
  const sync = (state: CustomerState) => {
    if (disposed) return;
    const context = state.isAuthenticated && state.user && state.activeWorkspace
      ? { actorId: state.user.id, workspaceId: state.activeWorkspace.id, authenticated: true } : null;
    const key = context ? JSON.stringify([context.actorId, context.workspaceId]) : "logged_out";
    if (previous === key) return;
    previous = key;
    void controller.setContext(context);
  };
  const unsubscribe = store.subscribe(sync);
  sync(store.getState());
  return {
    snapshot: controller.snapshot,
    refresh() {
      previous = null;
      sync(store.getState());
    },
    dispose() {
      disposed = true;
      unsubscribe();
      void controller.setContext(null);
    },
  };
}
