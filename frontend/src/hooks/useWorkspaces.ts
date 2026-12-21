"use client";

import { useEffect } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import toast from "react-hot-toast";

import { workspacesApi } from "@/api/workspaces";
import { useAppStore } from "@/store/useAppStore";
import { getErrorMessage } from "@/api/client";

import type {
  CompanySize,
  WorkspaceType,
} from "@/types/workspace";

export function useWorkspaces() {
  const activeWorkspace = useAppStore(
    (state) => state.activeWorkspace
  );

  const setActiveWorkspace = useAppStore(
    (state) => state.setActiveWorkspace
  );

  const query = useQuery({
    queryKey: ["workspaces"],
    queryFn: workspacesApi.list,

    staleTime: 30_000,

    retry: 2,
  });

  /*
   * Restore the previously selected workspace.
   */
  useEffect(() => {
    // The shell never assumes a payload shape: an answer that is not a list is
    // treated as "no list to restore from" instead of crashing every route.
    const workspaces = Array.isArray(query.data) ? query.data : [];
    if (workspaces.length === 0) {
      return;
    }

    const activeStillExists =
      activeWorkspace &&
      workspaces.some(
        (workspace) =>
          workspace.id === activeWorkspace.id
      );

    if (activeStillExists) {
      return;
    }

    const storedId =
      typeof window !== "undefined"
        ? localStorage.getItem(
            "active_workspace_id"
          )
        : null;

    const nextWorkspace =
      (storedId
        ? workspaces.find(
            (workspace) =>
              workspace.id === storedId
          )
        : null) ||
      workspaces[0];

    if (
      nextWorkspace &&
      nextWorkspace.id !== activeWorkspace?.id
    ) {
      setActiveWorkspace(nextWorkspace);
    }
  }, [
    query.data,
    activeWorkspace,
    setActiveWorkspace,
  ]);

  return query;
}

/*
 * ============================================================
 * CREATE WORKSPACE
 * ============================================================
 */

export function useCreateWorkspace() {
  const queryClient = useQueryClient();
  const setActiveWorkspace = useAppStore(
    (state) => state.setActiveWorkspace
  );

  return useMutation({
    mutationFn: (input: {
      type: WorkspaceType;
      name?: string;
      currency?: string;
      country?: string;
      company_size?: CompanySize;
    }) => {
      return workspacesApi.create(input);
    },

    onSuccess: (workspace) => {
      queryClient.clear();
      /*
       * Immediately make the new workspace active.
       */
      setActiveWorkspace(workspace);

      /*
       * Tell the user the operation succeeded.
       */
      toast.success(
        workspace.type === "business"
          ? "Business workspace created."
          : "Personal workspace created."
      );

      /*
       * IMPORTANT:
       *
       * Use a full navigation rather than router.push().
       *
       * The dashboard is protected and the active workspace is
       * persisted by the Zustand store.
       *
       * A real browser navigation guarantees that the dashboard
       * starts from the newly-created workspace.
       */
      window.location.replace("/dashboard");
    },

    onError: (error) => {
      toast.error(
        getErrorMessage(
          error,
          "Workspace could not be created. Please try again."
        )
      );
    },
  });
}

/*
 * ============================================================
 * SWITCH WORKSPACE
 * ============================================================
 */

export function useSwitchWorkspace() {
  const queryClient = useQueryClient();
  const setActiveWorkspace = useAppStore(
    (state) => state.setActiveWorkspace
  );

  return (
    workspace: Parameters<
      typeof setActiveWorkspace
    >[0]
  ) => {
    if (!workspace) {
      return;
    }

    // Abort outstanding reads (multi-page purchase-order loads included) before the cache is
    // dropped, so a delayed answer for the previous workspace cannot land anywhere.
    void queryClient.cancelQueries();
    queryClient.clear();
    setActiveWorkspace(workspace);

    window.location.replace("/dashboard");
  };
}
