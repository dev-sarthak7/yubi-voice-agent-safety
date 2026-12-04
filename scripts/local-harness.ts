/**
 * LOCAL DEVELOPMENT / CI HARNESS (NOT part of the production path).
 *
 * Why this exists
 * ---------------
 * The canonical way to run this system is docker compose (a real PostgreSQL
 * server). Some development/CI environments cannot start a native Postgres
 * server (for example a sandbox that blocks SysV/POSIX shared memory, which
 * Postgres needs). For those environments only, this harness
 * provides the SAME postgres wire protocol over TCP using PGlite
 * (@electric-sql/pglite, a WASM build of Postgres) exposed via
 * @electric-sql/pglite-socket. Prisma then connects to it with the ordinary
 * DATABASE_URL - identical code, identical SQL, no application changes.
 *
 * It also applies the Prisma migration SQL and can seed the policy catalog, so a
 * single command brings up a fully working database for the test/benchmark
 * suites.
 *
 * Usage:
 *   node --import tsx scripts/local-harness.ts [--port 55432] [--seed]
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const port = Number(arg("port", process.env.PGLITE_PORT ?? "55432"));
const dataDir = arg("dir", process.env.PGLITE_DIR ?? join(process.cwd(), ".pglite-data"));
const shouldSeed = process.argv.includes("--seed");

async function applyMigrations(db: PGlite): Promise<void> {
  const migrationsRoot = join(process.cwd(), "prisma", "migrations");
  const dirs = readdirSync(migrationsRoot)
    .filter((d) => !d.endsWith(".toml"))
    .sort();
  for (const dir of dirs) {
    const sql = readFileSync(join(migrationsRoot, dir, "migration.sql"), "utf8");
    // Split on statement boundaries carefully: Prisma emits simple ;-terminated
    // statements. PGlite can execute a multi-statement string directly via exec.
    await db.exec(sql);
    process.stderr.write(`applied migration ${dir}\n`);
  }
}

async function main(): Promise<void> {
  const db = await PGlite.create({ dataDir });
  await applyMigrations(db);

  process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${port}/postgres?schema=public`;

  // Start the wire-protocol server FIRST so the seed (and anything else) can
  // connect to it over TCP.
  // maxConnections must exceed the sum of all client pools (API + workers).
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 50 });
  await server.start();

  if (shouldSeed) {
    const { seedPolicies } = await import("./seed.js");
    const { createPrismaClient, disconnectPrisma } = await import("../src/database/client.js");
    const prisma = createPrismaClient();
    const res = await seedPolicies(prisma);
    process.stderr.write(`seeded policies: ${JSON.stringify(res)}\n`);
    await disconnectPrisma();
  }

  process.stdout.write(`PGLITE_READY postgresql://postgres@127.0.0.1:${port}/postgres\n`);
}

main().catch((err) => {
  process.stderr.write(`harness fatal: ${(err as Error).message}\n`);
  process.exit(1);
});
