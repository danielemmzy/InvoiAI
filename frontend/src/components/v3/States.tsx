import type { ReactNode } from "react";

/**
 * Canonical screen states.
 *
 * The product requires distinct, truthful states — a screen must never render a
 * loading skeleton, an empty state and a permission failure as the same thing.
 * Every state below is a real, distinguishable surface with its own accessible
 * role.
 */
function Shell({
  role,
  icon,
  title,
  body,
  action,
}: {
  role?: "status" | "alert";
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="v3-state" role={role}>
      {icon ? (
        <span aria-hidden="true" className="v3-badge v3-badge--neutral" style={{ width: 40, height: 40, padding: 0, justifyContent: "center" }}>
          <span className="sk-i sk-i-18">{icon}</span>
        </span>
      ) : null}
      <h2 className="v3-state-title">{title}</h2>
      {body ? <p className="v3-state-body">{body}</p> : null}
      {action}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return <Shell role="status" icon="inbox" title={title} body={body} action={action} />;
}

export function LoadingState({ title = "Loading", body }: { title?: string; body?: string }) {
  return <Shell role="status" icon="progress_activity" title={title} body={body} />;
}

export function ErrorState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return <Shell role="alert" icon="error" title={title} body={body} action={action} />;
}

export function PermissionDeniedState({ body, action }: { body?: string; action?: ReactNode }) {
  return (
    <Shell
      role="alert"
      icon="lock"
      title="You do not have access to this"
      body={body ?? "Ask a workspace owner to grant this permission."}
      action={action}
    />
  );
}

/**
 * Unavailable data — the request succeeded but the value cannot be stated.
 * Used for unsupported currency, a held scope total or a backend that cannot
 * answer yet. It is never replaced with a zero.
 */
export function UnavailableDataState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return <Shell role="status" icon="help" title={title} body={body ?? "This value is not available."} action={action} />;
}

/** Skeleton placeholder for a still-loading region. */
export function Skeleton({ height = 16, width = "100%", radius }: { height?: number; width?: number | string; radius?: number }) {
  return (
    <span
      className="v3-skeleton"
      aria-hidden="true"
      style={{ display: "block", height, width, borderRadius: radius }}
    />
  );
}

/** Labelled skeleton stack for a table that has not loaded yet. */
export function TableSkeleton({ rows = 4, label = "Loading rows" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} style={{ display: "grid", gap: 8 }}>
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} height={44} />
      ))}
    </div>
  );
}
