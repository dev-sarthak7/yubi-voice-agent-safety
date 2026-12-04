import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { getConfig } from "../shared/config.js";
import { getLogger } from "../shared/logger.js";

/**
 * Prisma client factory.
 *
 * We use the pg driver adapter so the SAME code path talks to:
 *   - a normal PostgreSQL server (docker compose / production), and
 *   - the PGlite-over-TCP harness used for local verification on machines where
 *     a native Postgres server cannot be started.
 * Both expose a standard postgres wire protocol on a TCP port, so Prisma is
 * agnostic to which one it is talking to.
 */

let prismaInstance: PrismaClient | null = null;
let pool: pg.Pool | null = null;

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  const cfg = getConfig();
  const url = databaseUrl ?? cfg.DATABASE_URL;
  pool = new pg.Pool({
    connectionString: url,
    max: cfg.DB_POOL_MAX,
    // A pooled connection to the local PGlite-over-TCP harness (single-threaded
    // WASM engine) can be dropped if the process is recycled; keep the pool
    // healthy rather than surfacing dead sockets as query failures.
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  const adapter = new PrismaPg(pool);
  return new PrismaClient({
    adapter,
    log: cfg.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export function getPrisma(): PrismaClient {
  if (!prismaInstance) prismaInstance = createPrismaClient();
  return prismaInstance;
}

export async function disconnectPrisma(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/** Readiness probe used by /health. */
export async function pingDatabase(): Promise<boolean> {
  try {
    const client = getPrisma();
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch (err) {
    getLogger().error({ err: (err as Error).message }, "database ping failed");
    return false;
  }
}
