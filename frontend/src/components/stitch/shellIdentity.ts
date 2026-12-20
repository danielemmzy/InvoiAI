/**
 * Shell identity helpers shared by the routes rendered on the Stitch shell.
 *
 * The shell shows the account holder, not an email slug, and a humanised
 * workspace role. Pure functions so routes stay one composition each and the
 * formatting cannot drift between screens.
 */

/** "sarah.jenkins@example.com" -> "Sarah Jenkins". */
export function displayName(email?: string | null) {
  if (!email) return "AP Specialist";
  return email
    .split("@")[0]
    .replace(/[._-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

/** "ap_specialist" -> "ap specialist". */
export function displayRole(role?: string | null) {
  if (!role) return "AP Specialist";
  return role.replace(/_/g, " ");
}

/** Workspace type -> the entity label the shell prints under the name. */
export function displayEntity(type?: string | null) {
  return type === "personal" ? "Personal workspace" : "AP entity";
}
