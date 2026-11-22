"use client";

import type { AnalysisResult, Finding } from "@graveyard/engine";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { findingId } from "@/lib/findings";

export interface AuthState {
  /** GitHub sign-in is set up on this deployment. */
  configured: boolean;
  login: string | null;
}

type Status =
  | { state: "pending"; url: string; passed: number; total: number }
  | { state: "ready"; url: string; total: number }
  | { state: "failed"; url: string; failing: string[] }
  | { state: "no-checks"; url: string }
  | { state: "closed"; url: string };

type Phase =
  | { step: "idle" }
  | { step: "confirm" }
  | { step: "working" }
  | { step: "opened"; number: number; url: string; existing: boolean; status?: Status }
  | { step: "error"; message: string };

const POLL_MS = 8000;

function describeStatus(status: Status | undefined): string {
  if (!status) return "Waiting for the repository's checks to start...";
  switch (status.state) {
    case "pending":
      return status.total === 0
        ? "Waiting for the repository's checks to start..."
        : `Checks are running: ${status.passed} of ${status.total} passed so far.`;
    case "ready":
      return `All ${status.total} ${status.total === 1 ? "check" : "checks"} passed. The pull request is marked ready for review.`;
    case "failed":
      return `${status.failing.length === 1 ? "Check" : "Checks"} ${status.failing.join(", ")} failed, so this code may be in use after all. The pull request stays a draft.`;
    case "no-checks":
      return "This repository runs no checks on pull requests, so the pull request stays a draft for a person to review.";
    case "closed":
      return "The pull request has been closed.";
  }
}

/**
 * Requirement 8: exorcise one ghost. Disabled with an explanation for uncertain ghosts (8.1),
 * requires GitHub sign-in (8.6), opens a draft pull request (8.3) and follows its checks (8.4, 8.5).
 */
export function Exorcise({
  result,
  finding,
  auth,
}: {
  result: AnalysisResult;
  finding: Extract<Finding, { kind: "ghost" }>;
  auth: AuthState | undefined;
}) {
  const [phase, setPhase] = useState<Phase>({ step: "idle" });
  const pathname = usePathname();
  const opened = phase.step === "opened" ? phase.number : undefined;
  const settled = phase.step === "opened" && phase.status !== undefined && phase.status.state !== "pending";

  useEffect(() => {
    if (opened === undefined || settled) return;
    let cancelled = false;
    const check = async (): Promise<void> => {
      try {
        const response = await fetch(`/api/exorcise/status?repo=${encodeURIComponent(result.repo)}&pr=${opened}`, { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const status = (await response.json()) as Status;
        setPhase((current) => (current.step === "opened" && current.number === opened ? { ...current, status } : current));
      } catch {
        // Try again on the next tick.
      }
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [opened, settled, result.repo]);

  if (finding.confidence === "uncertain") {
    return (
      <>
        <button type="button" className="button primary" disabled aria-describedby="exorcise-note">
          Exorcise
        </button>
        <p id="exorcise-note" className="hint">
          Exorcism is off for uncertain ghosts: Graveyard cannot prove this code is unused, so it will not offer to delete it.
        </p>
      </>
    );
  }
  if (!auth?.configured) {
    return (
      <>
        <button type="button" className="button primary" disabled aria-describedby="exorcise-note">
          Exorcise
        </button>
        <p id="exorcise-note" className="hint">
          {auth ? "GitHub sign-in is not set up on this deployment, so exorcism is unavailable here." : "Checking sign-in..."}
        </p>
      </>
    );
  }
  if (auth.login === null) {
    return (
      <>
        <a className="button primary" href={`/api/auth/login?return=${encodeURIComponent(pathname)}`}>
          Sign in with GitHub to exorcise
        </a>
        <p className="hint">
          Graveyard asks for permission to open pull requests on public repositories. Your token is kept only for this browser session.
        </p>
      </>
    );
  }

  const start = async (): Promise<void> => {
    setPhase({ step: "working" });
    try {
      const response = await fetch("/api/exorcise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo: result.repo, sha: result.sha, id: findingId(finding) }),
      });
      const data = (await response.json()) as {
        pullRequest?: { number: number; url: string };
        existing?: boolean;
        error?: { message: string };
      };
      if (!response.ok || !data.pullRequest)
        setPhase({ step: "error", message: data.error?.message ?? "The exorcism failed. Please try again." });
      else setPhase({ step: "opened", number: data.pullRequest.number, url: data.pullRequest.url, existing: data.existing ?? false });
    } catch {
      setPhase({ step: "error", message: "Could not reach the server. Please try again." });
    }
  };

  if (phase.step === "opened") {
    return (
      <div className="exorcism" role="status">
        <p>
          <a href={phase.url} target="_blank" rel="noreferrer">
            Draft pull request #{phase.number}
          </a>{" "}
          {phase.existing ? "was already open for this ghost." : "is open."}
        </p>
        <p className={`exorcism-state ${phase.status?.state ?? "pending"}`}>{describeStatus(phase.status)}</p>
      </div>
    );
  }
  if (phase.step === "confirm" || phase.step === "working") {
    return (
      <div className="exorcism">
        <p>
          Graveyard will open a <strong>draft</strong> pull request against <code>{result.repo}</code> from your account ({auth.login}) that
          removes this code. If you cannot push there, it uses a fork under your account. Nothing is merged.
        </p>
        <div className="exorcism-actions">
          <button type="button" className="button primary" disabled={phase.step === "working"} onClick={() => void start()}>
            {phase.step === "working" ? "Opening the pull request..." : "Open draft pull request"}
          </button>
          <button type="button" className="button" disabled={phase.step === "working"} onClick={() => setPhase({ step: "idle" })}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="button primary" onClick={() => setPhase({ step: "confirm" })}>
        Exorcise
      </button>
      {phase.step === "error" ? (
        <p className="form-error" role="alert">
          {phase.message}
        </p>
      ) : (
        <p className="hint">
          Opens a draft pull request that removes this code. It is marked ready only if the repository&apos;s own checks pass.
        </p>
      )}
    </>
  );
}
