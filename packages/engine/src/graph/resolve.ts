import * as ts from "typescript";
import path from "node:path";
import fs from "node:fs";

export type Resolver = (fromFile: string, specifier: string) => string | undefined;

interface TsConfig {
  config: ts.ParsedCommandLine;
  basePath: string;
}

/**
 * Load all tsconfig*.json and jsconfig.json files in the repo.
 */
function loadTsConfigs(dir: string, files: string[]): TsConfig[] {
  const configs: TsConfig[] = [];
  const configPaths = new Set<string>();
  const configNames = ["tsconfig.json", "tsconfig.dev.json", "tsconfig.prod.json", "jsconfig.json"];

  // Check root directory
  for (const name of configNames) {
    const configPath = path.join(dir, name);
    if (fs.existsSync(configPath)) {
      configPaths.add(configPath);
    }
  }

  // Check parent directories of each source file
  for (const file of files) {
    let current = path.dirname(file);
    const maxDepth = 10;
    let depth = 0;
    while (current && current !== "." && depth < maxDepth) {
      for (const name of configNames) {
        const configPath = path.join(dir, current, name);
        if (!configPaths.has(configPath) && fs.existsSync(configPath)) {
          configPaths.add(configPath);
        }
      }
      current = path.dirname(current);
      depth++;
    }
  }

  for (const configPath of configPaths) {
    try {
      const content = ts.readConfigFile(configPath, ts.sys.readFile);
      if (content.error) continue;

      const basePath = path.dirname(configPath);
      const parsed = ts.parseJsonConfigFileContent(
        content.config,
        ts.sys,
        basePath,
        undefined,
        configPath,
      );

      configs.push({ config: parsed, basePath });
    } catch {
      // Skip invalid configs
    }
  }

  return configs;
}

/**
 * Get the nearest tsconfig for a given file.
 */
function getNearestConfig(
  filePath: string,
  configs: TsConfig[],
): TsConfig | undefined {
  let current = path.dirname(filePath);
  const maxDepth = 10;
  let depth = 0;

  while (current && current !== "." && depth < maxDepth) {
    const config = configs.find((c) => c.basePath === current);
    if (config) return config;
    current = path.dirname(current);
    depth++;
  }

  // Return first config (usually root)
  return configs[0];
}

/**
 * Create a resolver function that resolves import specifiers to file paths.
 */
export function createResolver(
  dir: string,
  files: string[],
): Resolver {
  const configs = loadTsConfigs(dir, files);
  const fileSet = new Set(files);
  const fileWithoutExt = new Map<string, string>();

  // Map files without extension for .js -> .ts lookup
  for (const file of files) {
    const withoutExt = file.replace(/\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/, "");
    if (!fileWithoutExt.has(withoutExt)) {
      fileWithoutExt.set(withoutExt, file);
    }
  }

  return (fromFile: string, specifier: string): string | undefined => {
    // Skip external packages
    if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
      return undefined;
    }

    const fromDir = path.dirname(fromFile);
    const config = getNearestConfig(fromFile, configs);

    // Try to resolve using TypeScript first
    if (config) {
      try {
        const resolved = ts.resolveModuleName(
          specifier,
          path.join(dir, fromFile),
          config.config.options,
          ts.sys,
        );

        if (resolved.resolvedModule) {
          const resolvedPath = resolved.resolvedModule.resolvedFileName;
          // Check if it's in our file list
          const relativePath = path.relative(dir, resolvedPath).replace(/\\/g, "/");
          if (fileSet.has(relativePath)) {
            return relativePath;
          }

          // Handle .js -> .ts mapping
          const withoutExt = resolvedPath.replace(/\.js$/, "");
          const tsFile = fileWithoutExt.get(withoutExt);
          if (tsFile) {
            return tsFile;
          }
        }
      } catch {
        // Fall through to simple resolution
      }
    }

    // Fallback: simple relative resolution
    let resolved = path.resolve(dir, fromDir, specifier).replace(/\\/g, "/");
    
    // Add extensions
    const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cts", ".cjs", ""];
    for (const ext of extensions) {
      const withExt = resolved + ext;
      const relativePath = path.relative(dir, withExt).replace(/\\/g, "/");
      if (fileSet.has(relativePath)) {
        return relativePath;
      }
    }

    // Try without extension mapping .js -> .ts
    if (resolved.endsWith(".js")) {
      const withoutExt = resolved.slice(0, -3);
      const tsFile = fileWithoutExt.get(withoutExt);
      if (tsFile) {
        return tsFile;
      }
    }

    return undefined;
  };
}