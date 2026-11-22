import type { Finding } from "@graveyard/engine";
import { describe, expect, it } from "vitest";
import { BRANCH_PLOT, CELL_H, CELL_W, ROOT_PLOT, layoutGraveyard, neighbour, plotNames } from "@/scene/layout";

const ghost = (path: string, symbol = "x"): Finding => ({
  kind: "ghost",
  subtype: "export",
  path,
  line: 1,
  symbol,
  lastModified: "",
  reason: "",
  confidence: "certain",
  deadLines: 1,
});
const grave = (branch: string): Finding => ({ kind: "grave", branch, lastCommit: "", lastAuthor: "", behindBy: 0 });

describe("layoutGraveyard (Requirement 6.2)", () => {
  it("groups findings into one plot per top-level directory", () => {
    const layout = layoutGraveyard([ghost("src/a.ts"), ghost("src/deep/b.ts"), ghost("lib/c.ts"), ghost("index.ts"), grave("old")]);
    expect(layout.plots.map((p) => [p.name, p.count])).toEqual([
      ["src", 2],
      [ROOT_PLOT, 1],
      ["lib", 1],
      [BRANCH_PLOT, 1],
    ]);
    expect(layout.items.map((i) => i.plot)).toEqual(
      ["src", "src", "lib", ROOT_PLOT, BRANCH_PLOT].sort(
        (a, b) => layout.plots.findIndex((p) => p.name === a) - layout.plots.findIndex((p) => p.name === b),
      ),
    );
  });

  it("splits a dominant directory one level deeper", () => {
    const findings = [
      ...Array.from({ length: 8 }, (_, i) => ghost(`src/components/c${i}.tsx`)),
      ...Array.from({ length: 5 }, (_, i) => ghost(`src/utils/u${i}.ts`)),
      ghost("src/main.ts"),
      ghost("scripts/tool.ts"),
    ];
    expect([...new Set(plotNames(findings).values())].sort()).toEqual(["scripts", "src", "src/components", "src/utils"]);
  });

  it("is deterministic and independent of the order within a plot's neighbours", () => {
    const findings = Array.from({ length: 40 }, (_, i) => ghost(`pkg${i % 4}/file${i}.ts`, `s${i}`));
    const a = layoutGraveyard(findings);
    const b = layoutGraveyard(findings);
    expect(b).toEqual(a);
    expect(new Set(a.items.map((i) => i.id)).size).toBe(40);
  });

  it("keeps every sprite inside its plot and plots from overlapping", () => {
    const findings = [
      ...Array.from({ length: 137 }, (_, i) => ghost(`app/f${i}.ts`, `s${i}`)),
      ...Array.from({ length: 23 }, (_, i) => ghost(`server/f${i}.ts`)),
      ...Array.from({ length: 3 }, (_, i) => ghost(`f${i}.ts`)),
      ...Array.from({ length: 9 }, (_, i) => grave(`b${i}`)),
    ];
    const layout = layoutGraveyard(findings);
    for (const item of layout.items) {
      const plot = layout.plots.find((p) => p.name === item.plot);
      expect(plot).toBeDefined();
      if (!plot) continue;
      expect(item.x).toBeGreaterThanOrEqual(plot.x + CELL_W / 2 - 4);
      expect(item.x).toBeLessThanOrEqual(plot.x + plot.width - CELL_W / 2 + 4);
      expect(item.y).toBeGreaterThanOrEqual(plot.y + CELL_H / 2);
      expect(item.y).toBeLessThanOrEqual(plot.y + plot.height);
    }
    for (const a of layout.plots) {
      for (const b of layout.plots) {
        if (a === b) continue;
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${a.name} overlaps ${b.name}`).toBe(true);
      }
      expect(a.x + a.width).toBeLessThanOrEqual(layout.width);
      expect(a.y + a.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.plots.at(-1)?.name).toBe(BRANCH_PLOT);
  });

  it("handles no findings", () => {
    expect(layoutGraveyard([])).toEqual({ plots: [], items: [], width: 0, height: 0 });
  });
});

describe("neighbour (Requirement 6.6)", () => {
  const layout = layoutGraveyard(Array.from({ length: 12 }, (_, i) => ghost(`src/f${String(i).padStart(2, "0")}.ts`, `s${i}`)));
  const ids = layout.items.map((i) => i.id);
  it("starts at the first sprite and moves in the pressed direction", () => {
    expect(neighbour(layout.items, undefined, "right")).toBe(ids[0]);
    expect(neighbour(layout.items, ids[0], "right")).toBe(ids[1]);
    expect(neighbour(layout.items, ids[1], "left")).toBe(ids[0]);
    const below = neighbour(layout.items, ids[0], "down");
    expect(below).not.toBe(ids[0]);
    expect(neighbour(layout.items, below, "up")).toBe(ids[0]);
  });
  it("stays put at an edge and copes with an empty scene", () => {
    expect(neighbour(layout.items, ids[0], "left")).toBe(ids[0]);
    expect(neighbour(layout.items, ids[0], "up")).toBe(ids[0]);
    expect(neighbour([], undefined, "right")).toBeUndefined();
  });
});
