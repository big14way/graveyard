export interface RepoRef {
  owner: string;
  name: string;
}

export const REPO_FORMAT_MESSAGE = "Enter a public GitHub repository as owner/repo or https://github.com/owner/repo.";

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Requirement 1.2: accept `owner/repo` or a github.com URL (https, ssh, with or without `.git`,
 * with or without a trailing path such as `/tree/main`). Anything else is rejected.
 */
export function parseRepoInput(input: string): RepoRef | undefined {
  let text = input.trim();
  if (text === "") return undefined;
  let viaUrl = false;
  const ssh = /^git@github\.com:(.+)$/i.exec(text);
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(text);
  if (ssh?.[1] !== undefined) {
    text = ssh[1];
    viaUrl = true;
  } else if (url?.[1] !== undefined) {
    text = url[1].replace(/[?#].*$/, "");
    viaUrl = true;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /[@\s?#]/.test(text)) {
    return undefined;
  }
  const parts = text.split("/").filter((p) => p !== "");
  // A URL may carry a trailing path (/tree/main); a bare slug must be exactly owner/repo.
  if (parts.length < 2 || (!viaUrl && (parts.length !== 2 || text.split("/").length !== 2))) return undefined;
  const owner = parts[0] ?? "";
  const name = (parts[1] ?? "").replace(/\.git$/i, "");
  if (!SEGMENT.test(owner) || !SEGMENT.test(name) || name === "." || name === "..") return undefined;
  if (owner.startsWith("-") || owner.includes(".") || owner.includes("_")) return undefined;
  return { owner, name };
}

export function repoSlug(ref: RepoRef): string {
  return `${ref.owner}/${ref.name}`;
}
