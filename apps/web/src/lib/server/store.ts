import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** A tiny JSON key-value store. Results are cached under `owner/repo@sha` (Requirement 1.5). */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Files on local disk: used in development and on a single long-lived server. */
export class FileStore implements Store {
  constructor(private readonly dir: string) {}

  private file(key: string): string {
    return path.join(this.dir, `${hashKey(key)}.json`);
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.file(key), "utf8")) as T;
    } catch {
      return undefined;
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = this.file(key);
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temporary, JSON.stringify(value), "utf8");
    await rename(temporary, target);
  }
}

let shared: Store | undefined;

export function getStore(): Store {
  shared ??= new FileStore(process.env["GRAVEYARD_DATA_DIR"] ?? path.join(os.tmpdir(), "graveyard-data"));
  return shared;
}
