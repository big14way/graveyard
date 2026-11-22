import type { Finding } from "@graveyard/engine";
import { findingId } from "../lib/findings";

/** World units are "art pixels"; the renderer scales them up with nearest-neighbour sampling. */
export const CELL_W = 26;
export const CELL_H = 30;
const PLOT_PAD_X = 10;
const PLOT_PAD_TOP = 22;
const PLOT_PAD_BOTTOM = 10;
const PLOT_GAP = 18;
const MIN_COLS = 3;
const MAX_COLS = 30;
/** Plots and the graveyard as a whole are laid out wider than tall, to suit a landscape screen. */
const ASPECT = 2.3;
export const BRANCH_PLOT = "abandoned branches";
export const ROOT_PLOT = "(root)";

export interface Plot {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  count: number;
}

export interface PlacedFinding {
  id: string;
  finding: Finding;
  plot: string;
  /** Centre of the sprite's base, in world units. */
  x: number;
  y: number;
}

export interface GraveyardLayout {
  plots: Plot[];
  items: PlacedFinding[];
  width: number;
  height: number;
}

/** FNV-1a: a small, stable string hash so the same repository always lays out the same way. */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function directoryAt(path: string, depth: number): string {
  const segments = path.split("/");
  if (segments.length === 1) return ROOT_PLOT;
  return segments.slice(0, Math.min(depth, segments.length - 1)).join("/");
}

/**
 * Requirement 6.2: one plot per top-level directory. When a single directory holds most of the
 * findings (a lone `src/` or `packages/`), it is split one level deeper so the scene stays readable.
 */
export function plotNames(findings: readonly Finding[]): Map<string, string> {
  const located = findings.filter((f): f is Exclude<Finding, { kind: "grave" }> => f.kind !== "grave");
  const names = new Map<string, string>();
  const topCounts = new Map<string, number>();
  for (const f of located) {
    const top = directoryAt(f.path, 1);
    topCounts.set(top, (topCounts.get(top) ?? 0) + 1);
  }
  const split = new Set<string>();
  for (const [top, count] of topCounts) {
    if (top !== ROOT_PLOT && located.length >= 12 && count / located.length > 0.5) split.add(top);
  }
  for (const f of findings) {
    if (f.kind === "grave") {
      names.set(findingId(f), BRANCH_PLOT);
      continue;
    }
    const top = directoryAt(f.path, 1);
    names.set(findingId(f), split.has(top) ? directoryAt(f.path, 2) : top);
  }
  return names;
}

/** Place every finding. Pure and deterministic: the same findings always give the same layout (6.2). */
export function layoutGraveyard(findings: readonly Finding[]): GraveyardLayout {
  const names = plotNames(findings);
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const name = names.get(findingId(finding)) ?? ROOT_PLOT;
    const group = groups.get(name);
    if (group) group.push(finding);
    else groups.set(name, [finding]);
  }

  const sized = [...groups.entries()]
    .map(([name, members]) => {
      const cols = Math.min(MAX_COLS, Math.max(MIN_COLS, Math.ceil(Math.sqrt(members.length * ASPECT))));
      const rows = Math.ceil(members.length / cols);
      return {
        name,
        members,
        cols,
        width: cols * CELL_W + PLOT_PAD_X * 2,
        height: rows * CELL_H + PLOT_PAD_TOP + PLOT_PAD_BOTTOM,
      };
    })
    // Largest plots first; the branch cemetery always comes last.
    .sort(
      (a, b) =>
        Number(a.name === BRANCH_PLOT) - Number(b.name === BRANCH_PLOT) ||
        b.members.length - a.members.length ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );

  const totalArea = sized.reduce((sum, p) => sum + (p.width + PLOT_GAP) * (p.height + PLOT_GAP), 0);
  const widest = sized.reduce((max, p) => Math.max(max, p.width), 0);
  // Shelf packing wastes some height, so aim wider than the target shape.
  const rowLimit = Math.max(widest, Math.sqrt(totalArea * ASPECT * 1.7));

  const plots: Plot[] = [];
  const items: PlacedFinding[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  for (const plot of sized) {
    if (x > 0 && x + plot.width > rowLimit) {
      x = 0;
      y += rowHeight + PLOT_GAP;
      rowHeight = 0;
    }
    plots.push({ name: plot.name, x, y, width: plot.width, height: plot.height, count: plot.members.length });
    plot.members.forEach((finding, index) => {
      const id = findingId(finding);
      const seed = hashString(id);
      const jitterX = (seed % 7) - 3;
      const jitterY = ((seed >>> 8) % 5) - 2;
      items.push({
        id,
        finding,
        plot: plot.name,
        x: x + PLOT_PAD_X + (index % plot.cols) * CELL_W + CELL_W / 2 + jitterX,
        y: y + PLOT_PAD_TOP + Math.floor(index / plot.cols) * CELL_H + CELL_H - 4 + jitterY,
      });
    });
    x += plot.width + PLOT_GAP;
    rowHeight = Math.max(rowHeight, plot.height);
    width = Math.max(width, x - PLOT_GAP);
  }
  return { plots, items, width, height: sized.length === 0 ? 0 : y + rowHeight };
}

export type Direction = "left" | "right" | "up" | "down";

/**
 * Requirement 6.6: the sprite to move to when an arrow key is pressed. Picks the nearest item
 * that lies in the pressed direction, preferring ones roughly in line with the current item.
 */
export function neighbour(items: readonly PlacedFinding[], currentId: string | undefined, direction: Direction): string | undefined {
  const first = items[0];
  if (!first) return undefined;
  const current = items.find((i) => i.id === currentId);
  if (!current) return first.id;
  let best: PlacedFinding | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item.id === current.id) continue;
    const dx = item.x - current.x;
    const dy = item.y - current.y;
    const along = direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
    const across = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    // Must lie mostly in the pressed direction; sprites in the same row are only slightly offset.
    if (along <= 0.5 || along < across * 0.6) continue;
    const score = along + across * 3;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best?.id ?? current.id;
}
