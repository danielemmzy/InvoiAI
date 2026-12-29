"use client";

import { V3Icon } from "@/components/v3/icons";

/**
 * Workspace identity block in the sidebar (and inside the mobile drawer).
 * It states the active business and workspace; switching is delegated to the
 * caller so the shell stays presentational and no page invents its own copy.
 *
 * The approved rail card is: a light inset tile carrying the company glyph,
 * the company name, the `Current workspace` caption and a disclosure chevron —
 * the tile and the chevron come from the canonical icon registry.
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
  // The runtime appends the environment in parentheses ("Cedarline Consulting
  // (Synthetic)"); the card states the company, not the environment.
  const company = (name || "").replace(/\s*\([^)]*\)\s*$/, "").trim() || name;

  const body = (
    <>
      {/* The approved rail card carries the workspace glyph in a quiet inset
          tile. The glyph comes from the canonical registry — never a Material
          Symbols codepoint. */}
      <span className="sk-workspace-tile" aria-hidden="true">
        <V3Icon name="team" size="sm" />
      </span>
      <div className="sk-workspace-text">
        <span className="sk-workspace-name" title={company}>{company}</span>
        <span className="sk-workspace-entity">{entity ?? "Current workspace"}</span>
      </div>
      {onSwitch ? (
        <span className="sk-workspace-caret" aria-hidden="true">
          <V3Icon name="chevron-down" size="sm" />
        </span>
      ) : null}
    </>
  );

  if (!onSwitch) {
    return (
      <div className="sk-workspace" title={`Active workspace: ${company}`}>
        {body}
      </div>
    );
  }

  return (
    <button type="button" className="sk-workspace sk-workspace--button" onClick={onSwitch} aria-label={`Switch workspace, currently ${company}`}>
      {body}
    </button>
  );
}

export default WorkspaceSwitcher;
