/**
 * Which General Settings section a `?section=` value resolves to.
 *
 * `/dashboard/settings/organization` renders the three sections that have an
 * approved Stitch frame; every other section id belongs to the comprehensive
 * editor at `/dashboard/settings/organization/advanced`. Keeping the mapping in
 * one tested function means a tile in the approved settings hub can never point
 * at a section that silently renders the wrong screen.
 */

export type StitchSettingsSection = "account" | "general" | "team";

export type SettingsSectionTarget =
  | { kind: "stitch"; section: StitchSettingsSection }
  | { kind: "legacy"; section: string };

/** The frame-backed sections, in sub-navigation order. */
export const STITCH_SETTINGS_SECTIONS: StitchSettingsSection[] = ["account", "general", "team"];

/** Section ids used by the approved frames that are aliases of a live section. */
const ALIASES: Record<string, StitchSettingsSection> = {
  organization: "general",
  org: "general",
};

/**
 * Resolve a raw `?section=` value.
 * Missing or blank values land on the organization profile frame, which is the
 * frame the settings hub's "Organization Settings" tile opens.
 */
export function resolveSettingsSection(raw: string | null | undefined): SettingsSectionTarget {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return { kind: "stitch", section: "general" };
  if (ALIASES[value]) return { kind: "stitch", section: ALIASES[value] };
  if (STITCH_SETTINGS_SECTIONS.includes(value as StitchSettingsSection)) {
    return { kind: "stitch", section: value as StitchSettingsSection };
  }
  return { kind: "legacy", section: value };
}
