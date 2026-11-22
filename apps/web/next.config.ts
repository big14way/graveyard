import type { NextConfig } from "next";

const config: NextConfig = {
  // The engine reads files and runs git; keep it (and the TypeScript compiler it uses) out of the bundle.
  serverExternalPackages: ["@graveyard/engine", "typescript", "fast-glob", "execa"],
  poweredByHeader: false,
};

export default config;
