import { describe, expect, it } from "vitest";
import { ALL_SPRITES, HOUSE, HOUSE_LIGHTS, spriteSize } from "@/scene/sprites";

describe("sprite maps", () => {
  it.each(Object.entries(ALL_SPRITES))("%s is rectangular and only uses its palette", (_name, def) => {
    const { width, height } = spriteSize(def);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    for (const row of def.rows) {
      expect(row.length).toBe(width);
      for (const ch of row) expect(ch === "." || ch in def.palette, `unknown pixel "${ch}"`).toBe(true);
    }
  });

  it("aligns the house lights with the house", () => {
    expect(spriteSize(HOUSE_LIGHTS)).toEqual(spriteSize(HOUSE));
    HOUSE_LIGHTS.rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] === "y") expect(HOUSE.rows[y]?.[x], `light at ${x},${y}`).toBe("y");
      }
    });
  });
});
