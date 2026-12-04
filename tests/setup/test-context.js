import { createPrismaClient, disconnectPrisma } from "../../src/database/client.js";
import { createRedisConnection, createHealthRedis } from "../../src/queue/connection.js";
import { createEvaluationQueue } from "../../src/queue/queues.js";
import { createApp } from "../../src/api/app.js";
import { seedPolicies } from "../../scripts/seed.js";
import { getConfig, resetConfig } from "../../src/shared/config.js";
import { startWorker } from "../../src/workers/worker-entry.js";
import { testDatabaseUrl } from "./port-file.js";

/**
 * Shared test harness.
 *
 * Provides a singleton Prisma client + Redis connections + Express app + an
 * optional worker, plus fast helpers to reset state between tests. Tests run
 * file-serially (see vitest.config.js) so a single shared database is safe.
 */

let prisma = null;
let app = null;
let queue = null;
let redisBlocking = null;
let redisHealth = null;
let seeded = false;

export async function getContext() {
  resetConfigIfNeeded();
  if (!prisma) prisma = createPrismaClient();
  if (!redisBlocking) redisBlocking = createRedisConnection(getConfig());
  if (!redisHealth) redisHealth = createHealthRedis(getConfig());
  if (!queue) queue = createEvaluationQueue(redisBlocking, getConfig());
  if (!app) app = createApp({ prisma, redis: redisHealth, queue });
  if (!seeded) {
    await seedPolicies(prisma);
    seeded = true;
  }
  return { prisma, app, queue, redis: redisHealth };
}

function resetConfigIfNeeded() {
  // The config is memoised per-process; tests may tweak env vars before first use.
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = testDatabaseUrl();
  }
  resetConfig();
}

/** Remove all mutable rows. Policies are preserved (seeded once). */
export async function resetData(p) {
  // Order matters for FK constraints; use deleteMany on dependents first.
  await p.$executeRawUnsafe(`
    TRUNCATE TABLE
      findings, incidents, evaluation_runs, turns, call_events, adversarial_signals,
      conversations, dead_letter_jobs, idempotency_keys
    RESTART IDENTITY CASCADE;
  `);
}

export async function drainQueue(q) {
  await q.obliterate({ force: true }).catch(() => {});
}

/** Boot a worker with a given concurrency + optional contextual override. */
export function bootWorker(opts) {
  return startWorker({ prisma, concurrency: opts?.concurrency ?? 4, contextual: opts?.contextual });
}

export async function waitFor(predicate, { timeoutMs = 15_000, intervalMs = 100 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

export async function closeContext() {
  if (queue) {
    await queue.close().catch(() => {});
    queue = null;
  }
  redisBlocking?.disconnect();
  redisHealth?.disconnect();
  redisBlocking = null;
  redisHealth = null;
  await disconnectPrisma();
  prisma = null;
  app = null;
  seeded = false;
}
