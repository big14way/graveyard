import { err } from "../findings/types.js";
import type { BuildPatch } from "./types.js";

export type { Patch, PatchFile, PatchError, BuildPatch } from "./types.js";

/**
 * Build the patch that removes one `certain` ghost: the declaration (or the whole file) and any
 * imports and re-exports that only existed for it. Task 12.1 of the spec; not implemented yet.
 */
export const buildPatch: BuildPatch = (_dir, ghost) =>
  Promise.resolve(
    ghost.confidence === "uncertain"
      ? err({ kind: "uncertain", message: "Graveyard cannot prove this code is unused, so it will not remove it." })
      : err({ kind: "unsupported", message: "Exorcism patches are not available yet." }),
  );
