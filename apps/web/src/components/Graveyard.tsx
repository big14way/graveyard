"use client";

import type { AnalysisResult, AnalyzeError, Finding, Stage } from "@graveyard/engine";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KIND_LABEL, type Kind, findingDetail, findingLocation, findingTitle, plural } from "@/lib/findings";
import { type Direction, layoutGraveyard, neighbour } from "@/scene/layout";
import { GraveyardScene, type SceneHandle } from "@/scene/Scene";
import { FILE_GHOST, GHOST, GRAVE, HOUSE, type SpriteDef, TOMBSTONE } from "@/scene/sprites";
import { BoringTable } from "./BoringTable";
import { EvidencePanel } from "./EvidencePanel";
import type { AuthState } from "./Exorcise";
import { RepoForm } from "./RepoForm";
import { SpriteIcon } from "./SpriteIcon";

type Phase =
  | { status: "running"; stage: Stage }
  | { status: "done"; result: AnalysisResult; example: boolean }
  | { status: "error"; error: AnalyzeError };

type ApiResponse =
  | { status: "running"; jobId: string; stage: Stage }
  | { status: "done"; result: AnalysisResult; example?: boolean }
  | { status: "error"; error: AnalyzeError };

const STAGES: Array<{ stage: Stage; label: string }> = [
  { stage: "cloning", label: "Cloning the repository" },
  { stage: "graph", label: "Building the import graph" },
  { stage: "history", label: "Reading git history" },
  { stage: "branches", label: "Checking branches" },
  { stage: "scoring", label: "Scoring the findings" },
];

const KIND_SPRITE: Record<Kind, SpriteDef> = {
  ghost: GHOST,
  haunted: HOUSE,
  cursed: TOMBSTONE,
  grave: GRAVE,
};
const KINDS: Kind[] = ["ghost", "haunted", "cursed", "grave"];
const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = (): void => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

function useAnalysis(repo: string): Phase {
  const [phase, setPhase] = useState<Phase>({ status: "running", stage: "cloning" });
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (message: string): void => setPhase({ status: "error", error: { kind: "internal", message } });
    const apply = (response: ApiResponse): void => {
      if (response.status === "done") setPhase({ status: "done", result: response.result, example: response.example ?? false });
      else if (response.status === "error") setPhase({ status: "error", error: response.error });
      else {
        setPhase({ status: "running", stage: response.stage });
        timer = setTimeout(() => void poll(response.jobId), 1200);
      }
    };
    const poll = async (jobId: string): Promise<void> => {
      try {
        const response = await fetch(`/api/jobs/${jobId}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        apply((await response.json()) as ApiResponse);
      } catch (error) {
        if (!controller.signal.aborted)
          fail(error instanceof Error ? "Lost contact with the server. Please reload the page." : "Unknown error.");
      }
    };
    setPhase({ status: "running", stage: "cloning" });
    void (async () => {
      try {
        const response = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ repo }),
          signal: controller.signal,
        });
        apply((await response.json()) as ApiResponse);
      } catch {
        if (!controller.signal.aborted) fail("Could not reach the server. Please check your connection and try again.");
      }
    })();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [repo]);
  return phase;
}

export function Graveyard({ repo }: { repo: string }) {
  const phase = useAnalysis(repo);
  return (
    <div className="repo-page">
      <header className="top-bar">
        <Link href="/" className="brand">
          <SpriteIcon sprite={GHOST} scale={2} />
          <span>Graveyard</span>
        </Link>
        <RepoForm initial={repo} compact />
      </header>
      {phase.status === "running" && <Loading repo={repo} stage={phase.stage} />}
      {phase.status === "error" && <Failure repo={repo} error={phase.error} />}
      {phase.status === "done" && <Results result={phase.result} example={phase.example} />}
    </div>
  );
}

function Loading({ repo, stage }: { repo: string; stage: Stage }) {
  const current = STAGES.findIndex((s) => s.stage === stage);
  return (
    <main className="status-screen" aria-busy="true">
      <SpriteIcon sprite={GHOST} scale={6} className="float a" />
      <h1>Digging up {repo}</h1>
      <ol className="stages" aria-label="Analysis progress">
        {STAGES.map((entry, index) => (
          <li
            key={entry.stage}
            className={index < current ? "done" : index === current ? "current" : "todo"}
            aria-current={index === current ? "step" : undefined}
          >
            <span className="stage-mark" aria-hidden="true">
              {index < current ? "✓" : index === current ? "›" : "·"}
            </span>
            {entry.label}
            {index === current && <span className="sr-only"> (in progress)</span>}
          </li>
        ))}
      </ol>
      <p className="hint">Large repositories can take a minute or two. Results are cached, so the next visit is instant.</p>
    </main>
  );
}

function Failure({ repo, error }: { repo: string; error: AnalyzeError }) {
  const titles: Record<AnalyzeError["kind"], string> = {
    "invalid-repo": "That is not a repository",
    "not-found": "No such graveyard",
    "too-large": "This graveyard is too big",
    "no-js-ts": "Nothing here speaks JavaScript",
    "clone-timeout": "The digging took too long",
    internal: "Something went wrong",
  };
  return (
    <main className="status-screen" role="alert">
      <SpriteIcon sprite={GRAVE} scale={6} />
      <h1>{titles[error.kind]}</h1>
      <p className="error-message">{error.message}</p>
      <p className="hint">
        Repository: <code>{repo}</code>
      </p>
      <Link href="/" className="button primary">
        Try another repository
      </Link>
    </main>
  );
}

function Results({ result, example }: { result: AnalysisResult; example: boolean }) {
  const [mode, setMode] = useState<"scene" | "table">("scene");
  const [activeId, setActiveId] = useState<string>();
  const [openId, setOpenId] = useState<string>();
  const [hover, setHover] = useState<{ id: string; x: number; y: number }>();
  const [hidden, setHidden] = useState<ReadonlySet<Kind>>(new Set());
  const reducedMotion = useReducedMotion();
  const [auth, setAuth] = useState<AuthState>();
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json() as Promise<AuthState>)
      .then((state) => {
        if (!cancelled) setAuth(state);
      })
      .catch(() => {
        if (!cancelled) setAuth({ configured: false, login: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const sceneRef = useRef<SceneHandle>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const layout = useMemo(() => layoutGraveyard(result.findings), [result]);
  const byId = useMemo(() => new Map(layout.items.map((item) => [item.id, item.finding])), [layout]);
  const visibleItems = useMemo(() => layout.items.filter((item) => !hidden.has(item.finding.kind)), [layout, hidden]);
  const open = openId === undefined ? undefined : byId.get(openId);
  const status = hover ? byId.get(hover.id) : activeId === undefined ? undefined : byId.get(activeId);

  const select = useCallback((id: string | undefined) => {
    setActiveId(id);
    setOpenId(id);
  }, []);

  const toggleKind = (kind: Kind): void => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  // Requirement 6.6: arrow keys move between sprites, Enter opens the evidence panel.
  const onListKey = (event: React.KeyboardEvent): void => {
    const direction = ARROWS[event.key];
    if (direction) {
      event.preventDefault();
      const next = neighbour(visibleItems, activeId, direction);
      setActiveId(next);
      if (next !== undefined) listRef.current?.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(next)}"]`)?.focus();
    } else if (event.key === "Escape") {
      setOpenId(undefined);
    }
  };

  const counts: Record<Kind, number> = {
    ghost: result.summary.ghosts,
    haunted: result.summary.haunted,
    cursed: result.summary.cursed,
    grave: result.summary.graves,
  };
  const total = result.findings.length;
  const roving = activeId !== undefined && visibleItems.some((i) => i.id === activeId) ? activeId : visibleItems[0]?.id;

  return (
    <main className="results">
      <section className="summary" aria-label="Summary">
        <div className="repo-title">
          <h1>
            <a href={`https://github.com/${result.repo}`} target="_blank" rel="noreferrer">
              {result.repo}
            </a>
          </h1>
          <p>
            <a href={`https://github.com/${result.repo}/commit/${result.sha}`} target="_blank" rel="noreferrer">
              <code>{result.sha.slice(0, 7)}</code>
            </a>{" "}
            · {plural(result.stats.sourceFiles, "file")} · {plural(result.stats.commits, "commit")}
            {example ? " · saved example" : ""}
          </p>
        </div>
        <ul className="counts">
          {KINDS.map((kind) => (
            <li key={kind}>
              <button
                type="button"
                className={hidden.has(kind) ? "count off" : "count"}
                aria-pressed={!hidden.has(kind)}
                title={`${KIND_LABEL[kind].meaning}. Click to ${hidden.has(kind) ? "show" : "hide"}.`}
                onClick={() => toggleKind(kind)}
              >
                <SpriteIcon sprite={KIND_SPRITE[kind]} scale={kind === "haunted" ? 1 : 2} />
                <strong>{counts[kind].toLocaleString("en-US")}</strong>
                <span>{counts[kind] === 1 ? KIND_LABEL[kind].one : KIND_LABEL[kind].many}</span>
              </button>
            </li>
          ))}
          <li className="dead-lines">
            <strong>{result.summary.deadLines.toLocaleString("en-US")}</strong>
            <span>{result.summary.deadLines === 1 ? "line of dead code" : "lines of dead code"}</span>
          </li>
        </ul>
        <div className="mode" role="group" aria-label="View">
          <button
            type="button"
            className={mode === "scene" ? "button toggle on" : "button toggle"}
            aria-pressed={mode === "scene"}
            onClick={() => setMode("scene")}
          >
            Graveyard
          </button>
          <button
            type="button"
            className={mode === "table" ? "button toggle on" : "button toggle"}
            aria-pressed={mode === "table"}
            onClick={() => setMode("table")}
          >
            Boring mode
          </button>
        </div>
      </section>

      {result.warnings.length > 0 && (
        <details className="warnings">
          <summary>{plural(result.warnings.length, "note")} about this analysis</summary>
          <ul>
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="stage">
        <div className="stage-main">
          {total === 0 ? (
            <div className="status-screen">
              <SpriteIcon sprite={FILE_GHOST} scale={6} className="float a" />
              <h2>Nothing is buried here</h2>
              <p className="hint">No dead code, haunted houses, cursed files or abandoned branches were found in {result.repo}.</p>
            </div>
          ) : mode === "table" ? (
            <BoringTable result={result} hidden={hidden} onOpen={select} openId={openId} />
          ) : (
            <div className="scene-wrap">
              <GraveyardScene
                ref={sceneRef}
                layout={layout}
                selectedId={activeId}
                hiddenKinds={hidden}
                reducedMotion={reducedMotion}
                onSelect={select}
                onHover={setHover}
              />
              <ul
                ref={listRef}
                className="sprite-list"
                aria-label="Findings. Use the arrow keys to move between them and Enter to open the evidence."
                onKeyDown={onListKey}
              >
                {visibleItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-id={item.id}
                      tabIndex={item.id === roving ? 0 : -1}
                      onFocus={() => setActiveId(item.id)}
                      onClick={() => select(item.id)}
                    >
                      {describe(item.finding)}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="scene-tools" role="group" aria-label="Zoom">
                <button type="button" className="button icon" aria-label="Zoom in" onClick={() => sceneRef.current?.zoomBy(1.3)}>
                  +
                </button>
                <button type="button" className="button icon" aria-label="Zoom out" onClick={() => sceneRef.current?.zoomBy(1 / 1.3)}>
                  −
                </button>
                <button type="button" className="button icon wide" onClick={() => sceneRef.current?.fit()}>
                  Fit
                </button>
              </div>
              <p className="status-line" aria-live="polite">
                {status ? (
                  <>
                    <strong>{findingTitle(status)}</strong> {KIND_LABEL[status.kind].one.toLowerCase()} · {findingLocation(status)} ·{" "}
                    {findingDetail(status)}
                  </>
                ) : (
                  <span className="muted">
                    Drag to move, scroll to zoom, click a sprite for the evidence. Arrow keys and Enter work too.
                  </span>
                )}
              </p>
              {hover && status && (
                <div className="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }} aria-hidden="true">
                  <strong>{findingTitle(status)}</strong>
                  <span>{findingDetail(status)}</span>
                </div>
              )}
            </div>
          )}
        </div>
        {open && <EvidencePanel result={result} finding={open} auth={auth} onClose={() => setOpenId(undefined)} />}
      </div>
    </main>
  );
}

function describe(finding: Finding): string {
  const confidence = finding.kind === "ghost" ? `, ${finding.confidence}` : "";
  return `${KIND_LABEL[finding.kind].one}${confidence}: ${findingLocation(finding)}. ${findingDetail(finding)}`;
}
