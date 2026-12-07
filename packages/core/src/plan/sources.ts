// Where the plan's sources are in a vault (docs/plan.md "Where plan notes are searched"). The CLI walks the
// disk and the plugin asks Obsidian's file list; both apply these rules, so both build the plan from
// the same notes.

/** Top-level folders in which plan notes are never searched. Hidden folders are skipped as well. */
export const PLAN_EXCLUDED = ["Templates", "Assets", "Archive", "data", "raw", "openspec", "Metrics"] as const;
export const WEEKS_DIR = "Journal/Weeks";
export const DAILY_DIR = "Journal/Daily Notes";

/** Whether a vault-relative note path is searched for plan notes: not hidden, not in an excluded top-level folder. */
export function isSearchedNotePath(path: string): boolean {
  const parts = path.split("/");
  if (parts.some((p) => p.startsWith("."))) return false;
  return !(parts.length > 1 && (PLAN_EXCLUDED as readonly string[]).includes(parts[0]!));
}

/** A note directly in the weekly notes folder. */
export function isWeekNotePath(path: string): boolean {
  return path.startsWith(`${WEEKS_DIR}/`) && !path.slice(WEEKS_DIR.length + 1).includes("/") && path.toLowerCase().endsWith(".md");
}
