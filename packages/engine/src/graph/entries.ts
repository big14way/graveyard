import fs from "node:fs";
import path from "node:path";

export interface EntryContext {
  dir: string;
  files: string[];
  packageJsonExports: Set<string>;
  isNextJs: boolean;
}

/**
 * Check if a path is a Next.js page file.
 */
function isNextJsPage(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  
  // app directory: app/**/page.tsx, layout.tsx, route.ts, loading.tsx, error.tsx, not-found.tsx
  if (normalized.startsWith("app/")) {
    const name = path.basename(filePath);
    if (["page.ts", "page.tsx", "page.js", "page.jsx", 
         "layout.ts", "layout.tsx", "layout.js", "layout.jsx",
         "route.ts", "route.tsx", "route.js", "route.jsx",
         "loading.ts", "loading.tsx", "loading.js", "loading.jsx",
         "error.ts", "error.tsx", "error.js", "error.jsx",
         "not-found.ts", "not-found.tsx", "not-found.js", "not-found.jsx"].includes(name)) {
      return true;
    }
  }

  // pages directory: pages/**/*.ts, pages/**/*.tsx
  if (normalized.startsWith("pages/")) {
    return true;
  }

  // middleware.ts at the root
  if (normalized === "middleware.ts" || normalized.endsWith("/middleware.ts")) {
    return true;
  }

  return false;
}

/**
 * Check if a path is a config file.
 */
function isConfigFile(filePath: string): boolean {
  const name = path.basename(filePath);
  return name.includes(".config.") || 
         name === "next.config.js" || 
         name === "next.config.ts" ||
         name === "next.config.mjs";
}

/**
 * Check if a path is a Storybook story file.
 */
function isStoryFile(filePath: string): boolean {
  const name = path.basename(filePath);
  return name.endsWith(".stories.ts") || 
         name.endsWith(".stories.tsx") ||
         name.endsWith(".stories.js") ||
         name.endsWith(".stories.jsx");
}

/**
 * Check if a path is a test file.
 */
function isTestFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const name = path.basename(normalized);
  
  // Extension-based tests
  if (name.includes(".test.") || name.includes(".spec.")) {
    return true;
  }

  // Directory-based tests (check with and without leading slash)
  const normalizedWithSlash = "/" + normalized;
  if (normalized.includes("/__tests__/") || 
      normalized.includes("/__mocks__/") ||
      normalized.includes("/fixtures/") ||
      normalizedWithSlash.includes("/__tests__/") || 
      normalizedWithSlash.includes("/__mocks__/") ||
      normalizedWithSlash.includes("/fixtures/")) {
    return true;
  }

  return false;
}

/**
 * Check if a path is in a generated/build directory.
 */
function isInGeneratedDir(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const parts = normalized.split("/");
  
  return parts.some(part => 
    ["dist", "build", ".next", "node_modules", "vendor"].includes(part)
  );
}

/**
 * Check if a file is a type declaration file.
 */
function isTypeDeclaration(filePath: string): boolean {
  return filePath.endsWith(".d.ts") || filePath.endsWith(".d.tsx");
}

/**
 * Parse package.json and extract all entry points.
 */
function parsePackageJson(dir: string, files: string[]): Set<string> {
  const entries = new Set<string>();
  const packageJsonPaths = files.filter(f => f.endsWith("package.json"));

  for (const pkgPath of packageJsonPaths) {
    try {
      const fullPath = path.join(dir, pkgPath);
      const content = fs.readFileSync(fullPath, "utf-8");
      const pkg = JSON.parse(content);

      const fields = ["main", "module", "types", "bin", "exports"];
      
      for (const field of fields) {
        if (field === "exports" && pkg.exports) {
          // Handle exports field - could be object or string
          if (typeof pkg.exports === "string") {
            const entry = resolveEntry(pkg.exports, pkgPath, dir, files);
            if (entry) entries.add(entry);
          } else if (typeof pkg.exports === "object") {
            // Recursively extract all values from exports
            extractExportsValues(pkg.exports, entries, pkgPath, dir, files);
          }
        } else if (field === "bin" && pkg.bin) {
          if (typeof pkg.bin === "string") {
            const entry = resolveEntry(pkg.bin, pkgPath, dir, files);
            if (entry) entries.add(entry);
          } else if (typeof pkg.bin === "object") {
            for (const binEntry of Object.values(pkg.bin)) {
              const entry = resolveEntry(binEntry as string, pkgPath, dir, files);
              if (entry) entries.add(entry);
            }
          }
        } else if (pkg[field]) {
          const entry = resolveEntry(pkg[field] as string, pkgPath, dir, files);
          if (entry) entries.add(entry);
        }
      }
    } catch {
      // Skip invalid package.json
    }
  }

  return entries;
}

/**
 * Resolve an entry point path from package.json to a source file.
 */
function resolveEntry(entry: string, packageJsonPath: string, dir: string, files: string[]): string | null {
  if (!entry || entry.startsWith("http") || entry.startsWith(".")) {
    // Skip invalid or external entries
    return null;
  }

  // Handle subpath imports like ./dist/index.js
  let resolved = entry;
  
  // Remove file extension for matching
  if (resolved.endsWith(".js")) {
    resolved = resolved.slice(0, -3);
  }

  // Get package directory
  const pkgDir = path.dirname(packageJsonPath);
  
  // Try various extensions
  const extensions = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"];
  
  for (const ext of extensions) {
    const candidate = path.join(pkgDir, resolved + ext).replace(/\\/g, "/");
    const relativeToRoot = path.relative(dir, candidate);
    
    // Check if this file exists in our file list
    const normalized = relativeToRoot.replace(/\\/g, "/");
    if (files.includes(normalized) || 
        files.includes(normalized + ".ts") ||
        files.includes(normalized + ".tsx") ||
        files.includes(normalized + ".js") ||
        files.includes(normalized + ".jsx")) {
      return relativeToRoot;
    }
  }

  return null;
}

/**
 * Recursively extract all export values from package.json exports field.
 */
function extractExportsValues(
  exports: unknown,
  entries: Set<string>,
  packageJsonPath: string,
  dir: string,
  files: string[],
): void {
  if (typeof exports === "string") {
    const entry = resolveEntry(exports, packageJsonPath, dir, files);
    if (entry) entries.add(entry);
  } else if (Array.isArray(exports)) {
    for (const item of exports) {
      extractExportsValues(item, entries, packageJsonPath, dir, files);
    }
  } else if (typeof exports === "object" && exports !== null) {
    for (const value of Object.values(exports)) {
      extractExportsValues(value, entries, packageJsonPath, dir, files);
    }
  }
}

/**
 * Create the entry point context.
 */
export function createEntryContext(dir: string, files: string[]): EntryContext {
  const packageJsonExports = parsePackageJson(dir, files);
  
  // Check if this is a Next.js project
  const isNextJs = files.some(f => 
    f.startsWith("app/") || 
    f.startsWith("pages/") || 
    f === "middleware.ts"
  );

  return {
    dir,
    files,
    packageJsonExports,
    isNextJs,
  };
}

/**
 * Check if a file is an entry point.
 */
export function isEntryPoint(filePath: string, ctx: EntryContext): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  // Check package.json entries
  if (ctx.packageJsonExports.has(normalized)) {
    return true;
  }

  // Check if in generated/dist directory
  if (isInGeneratedDir(normalized)) {
    return true;
  }

  // Check if type declaration
  if (isTypeDeclaration(normalized)) {
    return true;
  }

  // Check Next.js pages
  if (ctx.isNextJs && isNextJsPage(normalized)) {
    return true;
  }

  // Check config files
  if (isConfigFile(normalized)) {
    return true;
  }

  // Check Storybook stories
  if (isStoryFile(normalized)) {
    return true;
  }

  // Check test files
  if (isTestFile(normalized)) {
    return true;
  }

  return false;
}