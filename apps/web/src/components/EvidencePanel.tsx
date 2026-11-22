"use client";

import type { AnalysisResult, Finding } from "@graveyard/engine";
import { type ReactNode, useEffect, useRef } from "react";
import { KIND_LABEL, findingTitle, githubUrl, percent, plural, shortDate, timeAgo } from "@/lib/findings";
import { FILE_GHOST, GHOST, GRAVE, HOUSE, TOMBSTONE } from "@/scene/sprites";
import { SpriteIcon } from "./SpriteIcon";

function when(iso: string, now: Date): string {
  const date = shortDate(iso);
  return date === "" ? "Unknown" : `${date} (${timeAgo(iso, now)})`;
}

function rows(finding: Finding, now: Date): Array<[string, ReactNode]> {
  switch (finding.kind) {
    case "ghost":
      return [
        ["Kind", finding.subtype === "file" ? "Unused file" : "Unused export"],
        ["File", <code key="p">{finding.path}</code>],
        ...(finding.subtype === "export"
          ? ([
              ["Symbol", <code key="s">{finding.symbol}</code>],
              ["Line", finding.line],
            ] as Array<[string, ReactNode]>)
          : []),
        ["Dead lines", finding.deadLines.toLocaleString("en-US")],
        ["Last modified", when(finding.lastModified, now)],
        [
          "Confidence",
          <span key="c" className={`badge ${finding.confidence}`}>
            {finding.confidence}
          </span>,
        ],
        ["Why", finding.reason],
      ];
    case "haunted":
      return [
        ["File", <code key="p">{finding.path}</code>],
        ["Owner", finding.owner],
        ["Owner's share", `${percent(finding.ownerShare)} of ${plural(finding.totalLines, "added line")}`],
        ["Owner's last commit", when(finding.ownerLastCommit, now)],
        ["Why", "One author wrote at least 80% of this file and has not committed to the repository for 180 days or more."],
      ];
    case "cursed":
      return [
        ["File", <code key="p">{finding.path}</code>],
        ["Changes in 12 months", finding.changeCount.toLocaleString("en-US")],
        ["Bug-fix commits", finding.bugFixCount.toLocaleString("en-US")],
        [
          "Most recent fixes",
          <ul key="f" className="fix-list">
            {finding.recentFixes.map((subject, index) => (
              <li key={`${index}:${subject}`}>{subject}</li>
            ))}
          </ul>,
        ],
        ["Why", "This file is in the top 10% for changes in the last 12 months and at least 3 of those commits were bug fixes."],
      ];
    case "grave":
      return [
        ["Branch", <code key="b">{finding.branch}</code>],
        ["Last commit", when(finding.lastCommit, now)],
        ["Last author", finding.lastAuthor],
        ["Behind the default branch", plural(finding.behindBy, "commit")],
        ["Why", "This branch was never merged and has had no commits for 90 days or more."],
      ];
  }
}

/** Requirement 6.3: every field of the selected finding, with a link to the evidence on GitHub. */
export function EvidencePanel({ result, finding, onClose }: { result: AnalysisResult; finding: Finding; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const now = new Date(result.analyzedAt);
  const sprite =
    finding.kind === "ghost"
      ? finding.subtype === "file"
        ? FILE_GHOST
        : GHOST
      : finding.kind === "haunted"
        ? HOUSE
        : finding.kind === "cursed"
          ? TOMBSTONE
          : GRAVE;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="evidence" aria-label={`Evidence for ${findingTitle(finding)}`}>
      <header>
        <SpriteIcon sprite={sprite} scale={finding.kind === "haunted" ? 2 : 3} />
        <div>
          <p className="eyebrow">{KIND_LABEL[finding.kind].one}</p>
          <h2>{findingTitle(finding)}</h2>
        </div>
        <button ref={closeRef} type="button" className="button icon" aria-label="Close evidence" onClick={onClose}>
          ×
        </button>
      </header>
      <dl>
        {rows(finding, now).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="evidence-actions">
        <a className="button" href={githubUrl(result, finding)} target="_blank" rel="noreferrer">
          View on GitHub
        </a>
        {finding.kind === "ghost" && <Exorcise finding={finding} />}
      </div>
    </aside>
  );
}

/** Requirement 8.1: exorcism is disabled for uncertain ghosts, and says why. */
function Exorcise({ finding }: { finding: Extract<Finding, { kind: "ghost" }> }) {
  if (finding.confidence === "uncertain") {
    return (
      <>
        <button type="button" className="button primary" disabled aria-describedby="exorcise-why">
          Exorcise
        </button>
        <p id="exorcise-why" className="hint">
          Exorcism is off for uncertain ghosts: Graveyard cannot prove this code is unused, so it will not offer to delete it.
        </p>
      </>
    );
  }
  return (
    <>
      <button type="button" className="button primary" disabled aria-describedby="exorcise-why">
        Exorcise
      </button>
      <p id="exorcise-why" className="hint">
        Exorcism opens a draft pull request that removes this code and only marks it ready once the repository&apos;s own checks pass. It is
        being connected.
      </p>
    </>
  );
}
