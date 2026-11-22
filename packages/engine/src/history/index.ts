export { readHistory, parseLog, parseRename, LOG_FORMAT } from "./log.js";
export type { Commit, FileChange, History } from "./log.js";
export { followRenames, lastModifiedByPath } from "./paths.js";
export { normaliseEmail } from "./authors.js";
export { findHaunted, ownershipByPath, HAUNTED_MIN_SHARE, HAUNTED_ABSENCE_DAYS, HAUNTED_MIN_LINES } from "./haunted.js";
export type { HauntedFinding, HauntedOptions } from "./haunted.js";
export { findCursed, activityByPath, topTenPercentThreshold, isBugFix, BUG_FIX_PATTERN } from "./cursed.js";
export type { CursedFinding, CursedOptions } from "./cursed.js";
