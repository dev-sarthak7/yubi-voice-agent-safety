import { readFileSync, readdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { writeDbPort } from "./port-file.js";

/**
 * Vitest global setup.
 *
 * Brings up an ephemeral Postgres-compatible server (PGlite over TCP) on a free
 * port, applies the Prisma migration SQL, and exports DATABASE_URL for the test
 * workers. This makes the integration/invariant suites run against a REAL
 * database engine with real constraints - not mocks.
 *
 * If a DATABASE_URL is already provided (e.g. a real Postgres in CI), we use it
 * instead of starting PGlite.
 */

export default async function setup(): Promise<() => Promise<void>> {
  if (process.env.DATABASE_URL && process.env.TEST_USE_EXTERNAL_DB === "1") {
    return async () => {};
  }

  const PORT = await findFreePort();
  const dataDir = mkdtempSync(join(tmpdir(), "yubi-pglite-"));
  const db = await PGlite.create({ dataDir });

  const migrationsRoot = join(process.cwd(), "prisma", "migrations");
  for (const dir of readdirSync(migrationsRoot)
    .filter((d) => !d.endsWith(".toml"))
    .sort()) {
    await db.exec(readFileSync(join(migrationsRoot, dir, "migration.sql"), "utf8"));
  }

  const server = new PGLiteSocketServer({ db, port: PORT, host: "127.0.0.1", maxConnections: 50 });
  await server.start();

  // Record the chosen port so test workers can build DATABASE_URL.
  writeDbPort(PORT);
  process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${PORT}/postgres?schema=public`;
  process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
  process.env.REDIS_HOST = process.env.REDIS_HOST ?? "127.0.0.1";
  process.env.REDIS_PORT = process.env.REDIS_PORT ?? "6379";
  process.env.PROCESSING_VERSION = "ptest";

  return async () => {
    await server.stop().catch(() => {});
    await db.close().catch(() => {});
  };
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}
