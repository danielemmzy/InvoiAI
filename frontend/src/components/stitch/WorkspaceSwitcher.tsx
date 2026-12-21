"use client";

/**
 * Workspace identity block in the sidebar (and inside the mobile drawer).
 * It states the active business and workspace; switching is delegated to the
 * caller so the shell stays presentational and no page invents its own copy.
 */
export function WorkspaceSwitcher({
  name,
  entity,
  onSwitch,
}: {
  name: string;
  entity?: string;
  onSwitch?: () => void;
}) {
  const body = (
    <>
      <div className="sk-workspace-text">
        <span className="sk-workspace-name">{name}</span>
        <span className="sk-workspace-entity">{entity ?? "AP entity"}</span>
      </div>
      {onSwitch ? <span aria-hidden="true" className="sk-i" style={{ color: "var(--sk-text-secondary)" }}>unfold_more</span> : null}
    </>
  );

  if (!onSwitch) {
    return (
      <div className="sk-workspace" title={`Active workspace: ${name}`}>
        {body}
      </div>
    );
  }

  return (
    <button type="button" className="sk-workspace sk-workspace--button" onClick={onSwitch} aria-label={`Switch workspace, currently ${name}`}>
      {body}
    </button>
  );
}

export default WorkspaceSwitcher;
