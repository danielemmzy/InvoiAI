"use client";

// ============================================================
// SECURITY FIX (see SECURITY_FIXES_APPLIED.md item #2):
// accessToken / refreshToken are gone from this store entirely — they
// never touch localStorage (directly or via zustand's persist) again.
// The backend's httpOnly cookies are the only place a session token
// lives now. This store only tracks who's logged in and which
// workspace is active, both of which are fine to persist since
// neither is a credential on its own.
// ============================================================

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { User } from "@/types";
import type { WorkspaceSummary } from "@/types/workspace";
import { advanceSessionEpoch } from "@/lib/request-context";
import { approvalStorage, draftStorage, scrubSensitiveStateOnSignOut } from "@/lib/approvalAttempt";

interface AppState {
  user: User | null;
  isAuthenticated: boolean;
  sidebarOpen: boolean;
  uploadProgress: number;
  activeWorkspace: WorkspaceSummary | null;
  /**
   * Increments on every workspace switch (including A→B→A). An asynchronous
   * submission captures it up front and re-checks it after each await, so a
   * stale answer can never be attributed to the workspace that is live now.
   * The payment submission boundary and the instruction-read receipt carry the
   * epoch they were issued in for the same reason.
   */
  workspaceEpoch: number;

  setAuth: (user: User) => void;

  updateUser: (user: User) => void;

  logout: () => void;

  setSidebarOpen: (open: boolean) => void;
  setUploadProgress: (p: number) => void;
  setActiveWorkspace: (workspace: WorkspaceSummary | null) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      sidebarOpen: true,
      uploadProgress: 0,
      activeWorkspace: null,
      workspaceEpoch: 1,

      setAuth: (user) => {
        if (typeof window !== "undefined") {
          advanceSessionEpoch(localStorage);
        }
        set({
          user,
          isAuthenticated: true,
        });
      },

      updateUser: (user) => set({ user }),

      setActiveWorkspace: (workspace) => {
        if (typeof window !== "undefined") {
          if (workspace) {
            localStorage.setItem("active_workspace_id", workspace.id);
          } else {
            localStorage.removeItem("active_workspace_id");
          }
        }
        set((state) => ({
          activeWorkspace: workspace,
          workspaceEpoch:
            state.activeWorkspace?.id === workspace?.id ? state.workspaceEpoch : state.workspaceEpoch + 1,
        }));
      },

      logout: () => {
        if (typeof window !== "undefined") {
          // A draft note belongs to the session that typed it: signing out drops
          // every note in this tab (in session storage, where this build keeps
          // it) plus the blob an older build left in local storage, so the same
          // person signing back in cannot restore a note written before the
          // sign-out. An unresolved decision record is kept — it is the record
          // of a write that may already have happened, and it must stay locked
          // until the approval record is read back. The same-tab MFA return path
          // is a separate key and is preserved.
          try {
            scrubSensitiveStateOnSignOut({
              local: approvalStorage(),
              session: draftStorage(),
            });
          } catch {
            /* a blocked storage keeps its own copy; nothing here is a credential */
          }
          advanceSessionEpoch(localStorage);
          localStorage.removeItem("invoiai-store");
          localStorage.removeItem("active_workspace_id");
        }

        set((state) => ({
          user: null,
          isAuthenticated: false,
          activeWorkspace: null,
          workspaceEpoch: state.workspaceEpoch + 1,
        }));
      },

      setSidebarOpen: (open) =>
        set({
          sidebarOpen: open,
        }),

      setUploadProgress: (uploadProgress) =>
        set({
          uploadProgress,
        }),
    }),
    {
      name: "invoiai-store",

      // Bumped from 2 -> 3: accessToken/refreshToken no longer exist on
      // this store's shape at all. Anyone rehydrating an old v2 payload
      // gets a clean logged-out state instead of a store with stray
      // token fields nothing reads anymore.
      version: 3,

      migrate: (persistedState: unknown, version) => {
        if (version < 3) {
          return {
            user: null,
            isAuthenticated: false,
            activeWorkspace: null,
            workspaceEpoch: 1,
          };
        }

        return persistedState;
      },

      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
        activeWorkspace: state.activeWorkspace,
      }),
    }
  )
);
