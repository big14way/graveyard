import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Test against the engine's source so no build step is needed first.
    alias: { "@graveyard/engine": fileURLToPath(new URL("../engine/src/index.ts", import.meta.url)) },
  },
});
