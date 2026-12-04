import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The global setup starts an ephemeral database on a dynamically chosen free
 * port and records it here so test workers (which run in separate processes and
 * therefore cannot read the setup process's mutated env) can build the same
 * DATABASE_URL. Using a fresh port each run avoids collisions with any stale
 * listener left behind by a previously interrupted run.
 */
export const PORT_FILE = join(tmpdir(), "yubi-test-db-port");

export function writeDbPort(port: number): void {
  writeFileSync(PORT_FILE, String(port));
}

export function readDbPort(): number | null {
  try {
    const p = Number(readFileSync(PORT_FILE, "utf8").trim());
    return Number.isFinite(p) ? p : null;
  } catch {
    return null;
  }
}

export function testDatabaseUrl(): string {
  const port = readDbPort() ?? 55460;
  return `postgresql://postgres@127.0.0.1:${port}/postgres?schema=public`;
}
