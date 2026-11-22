import type { Finding, Result } from "../findings/types.js";

export type GhostFinding = Extract<Finding, { kind: "ghost" }>;

/** One file changed by an exorcism. */
export interface PatchFile {
  /** Repo-relative posix path. */
  path: string;
  /** Content before the patch. */
  before: string;
  /** Content after the patch; `null` when the file is deleted. */
  after: string | null;
}

/** The smallest change that removes one ghost (Requirement 8.2). */
export interface Patch {
  /** Every file the patch touches, sorted by path. Files whose content would not change are not listed. */
  files: PatchFile[];
  /** The same change as a unified diff (`git apply` compatible), for showing to the user. */
  diff: string;
  /** One line describing the change, usable as a commit subject. */
  summary: string;
}

export type PatchError =
  /** The ghost is `uncertain`: Graveyard never deletes what it cannot prove unused (Requirement 8.1). */
  | { kind: "uncertain"; message: string }
  /** The file or symbol is no longer where the finding says it is. */
  | { kind: "stale"; message: string }
  /** The declaration has a shape that cannot be removed safely on its own. */
  | { kind: "unsupported"; message: string };

export type BuildPatch = (dir: string, ghost: GhostFinding) => Promise<Result<Patch, PatchError>>;
