"use client";

import { useEffect } from "react";
import { useAppStore } from "@/store/useAppStore";
import { approvalStorage, draftStorage, sweepSensitiveState } from "@/lib/approvalAttempt";
import { SAFE_STATE_IDLE_MS } from "@/lib/safeState";

/** How often the open tab re-checks the idle window while nothing hides it. */
const SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * App-level copy of the sensitive-state sweep.
 *
 * The same policy runs when a decision screen opens, but the notes and stale
 * selections must not depend on that screen being the one on view: they belong
 * to the session and the app, so this boundary keeps them in line while the
 * operator is anywhere in the app — when the app becomes visible again after
 * being hidden (a backgrounded tab that slept past the idle window), while the
 * tab stays open and the idle window closes, and when there is no active
 * identity at all (signed out, session expired).
 *
 * It waits for the persisted session to be read before treating "not
 * authenticated" as "signed out": a freshly loaded page (the same-tab MFA
 * return, a reload) has not restored the session on the first render yet, and
 * dropping the notes then would break the valid same-session MFA return.
 *
 * It only ever removes notes and opaque step selections. The unresolved
 * dispatch locks are never touched, and the same-tab MFA return path is another
 * key — so a valid same-session MFA return keeps its note and its destination.
 */
export default function SensitiveStateLifecycle() {
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);
  const userId = useAppStore((state) => state.user?.user_id ?? null);
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id ?? null);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;

    const sweep = () => {
      if (!useAppStore.persist.hasHydrated()) return;
      const state = useAppStore.getState();
      const signedIn = state.isAuthenticated;
      try {
        sweepSensitiveState({
          workspaceId: signedIn ? state.activeWorkspace?.id ?? null : null,
          userId: signedIn ? state.user?.user_id ?? null : null,
          maxAgeMs: SAFE_STATE_IDLE_MS,
          local: approvalStorage(),
          session: draftStorage(),
        });
      } catch {
        /* a storage refusal must not break the screen */
      }
    };

    const start = () => {
      if (disposed) return;
      sweep();
      const onVisibility = () => {
        if (document.visibilityState === "visible") sweep();
      };
      document.addEventListener("visibilitychange", onVisibility);
      const timer = window.setInterval(sweep, SWEEP_INTERVAL_MS);
      stop = () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.clearInterval(timer);
      };
    };

    if (useAppStore.persist.hasHydrated()) {
      start();
    } else {
      const unsubscribe = useAppStore.persist.onFinishHydration(() => {
        unsubscribe();
        start();
      });
    }

    return () => {
      disposed = true;
      stop?.();
    };
  }, [isAuthenticated, userId, workspaceId]);

  return null;
}
