import { Octokit } from "@octokit/rest";
import type { CheckResult, ExorciseGitHub, PullRequestInfo, RepoCoordinates } from "./exorcise";

const FORK_WAIT_ATTEMPTS = 20;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface RawPull {
  number: number;
  html_url: string;
  node_id: string;
  draft?: boolean;
  state: string;
  head: { sha: string };
  created_at: string;
}

function toInfo(pull: RawPull): PullRequestInfo {
  return {
    number: pull.number,
    url: pull.html_url,
    nodeId: pull.node_id,
    draft: pull.draft ?? false,
    state: pull.state === "open" ? "open" : "closed",
    headSha: pull.head.sha,
    createdAt: pull.created_at,
  };
}

/** {@link ExorciseGitHub} over the REST and GraphQL APIs, acting as the user whose token is given. */
export function createExorciseGitHub(token: string): ExorciseGitHub {
  const octokit = new Octokit({ auth: token, userAgent: "graveyard" });
  const at = (repo: RepoCoordinates): { owner: string; repo: string } => ({ owner: repo.owner, repo: repo.name });

  return {
    async viewer() {
      const { data } = await octokit.rest.users.getAuthenticated();
      return { login: data.login };
    },
    async repository(repo) {
      const { data } = await octokit.rest.repos.get(at(repo));
      return { defaultBranch: data.default_branch, canPush: data.permissions?.push === true };
    },
    async ensureFork(repo) {
      const { data } = await octokit.rest.repos.createFork(at(repo));
      const fork = { owner: data.owner.login, name: data.name };
      // Forking is asynchronous; wait until the fork answers.
      for (let attempt = 0; attempt < FORK_WAIT_ATTEMPTS; attempt++) {
        try {
          await octokit.rest.repos.get(at(fork));
          return fork;
        } catch {
          await sleep(1500);
        }
      }
      throw new Error("The fork was not ready in time. Please try again in a minute.");
    },
    async commitPatch(target, { branch, baseSha, message, files }) {
      const where = at(target);
      const { data: base } = await octokit.rest.git.getCommit({ ...where, commit_sha: baseSha });
      const tree = await Promise.all(
        files.map(async (file) => {
          if (file.after === null) return { path: file.path, mode: "100644" as const, type: "blob" as const, sha: null };
          const { data: blob } = await octokit.rest.git.createBlob({ ...where, content: file.after, encoding: "utf-8" });
          return { path: file.path, mode: "100644" as const, type: "blob" as const, sha: blob.sha };
        }),
      );
      const { data: newTree } = await octokit.rest.git.createTree({ ...where, base_tree: base.tree.sha, tree });
      const { data: commit } = await octokit.rest.git.createCommit({ ...where, message, tree: newTree.sha, parents: [baseSha] });
      try {
        await octokit.rest.git.createRef({ ...where, ref: `refs/heads/${branch}`, sha: commit.sha });
      } catch {
        await octokit.rest.git.updateRef({ ...where, ref: `heads/${branch}`, sha: commit.sha, force: true });
      }
    },
    async findOpenPullRequest(upstream, head) {
      const { data } = await octokit.rest.pulls.list({ ...at(upstream), head, state: "open", per_page: 1 });
      const first = data[0];
      return first ? toInfo(first) : undefined;
    },
    async openDraftPullRequest(upstream, input) {
      const { data } = await octokit.rest.pulls.create({ ...at(upstream), ...input, draft: true, maintainer_can_modify: true });
      return toInfo(data);
    },
    async pullRequest(upstream, number) {
      const { data } = await octokit.rest.pulls.get({ ...at(upstream), pull_number: number });
      return toInfo(data);
    },
    async checks(upstream, sha) {
      const where = at(upstream);
      const [runs, statuses] = await Promise.all([
        octokit.paginate(octokit.rest.checks.listForRef, { ...where, ref: sha, per_page: 100 }),
        octokit.rest.repos.getCombinedStatusForRef({ ...where, ref: sha, per_page: 100 }),
      ]);
      const results: CheckResult[] = runs.map((run) => ({
        name: run.name,
        state:
          run.status !== "completed"
            ? "pending"
            : run.conclusion === "success" || run.conclusion === "neutral" || run.conclusion === "skipped"
              ? "success"
              : "failure",
      }));
      for (const status of statuses.data.statuses) {
        results.push({
          name: status.context,
          state: status.state === "success" ? "success" : status.state === "pending" ? "pending" : "failure",
        });
      }
      return results;
    },
    async markReadyForReview(nodeId) {
      await octokit.graphql(
        "mutation ($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
        { id: nodeId },
      );
    },
  };
}
