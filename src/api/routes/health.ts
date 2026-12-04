import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import type IORedis from "ioredis";

/**
 * Health + readiness endpoints (Section 6 requirement).
 *
 * GET /healthz   - liveness: process is up (always 200 if the event loop serves)
 * GET /readyz    - readiness: DB + Redis reachable
 *
 * They are used by container orchestrators and by the System Monitoring page.
 */

export function createHealthRouter(prisma: PrismaClient, redis: IORedis): Router {
  const router = Router();

  router.get("/healthz", (_req, res) => {
    res.json({ status: "ok", uptimeSec: Math.round(process.uptime()), timestamp: new Date().toISOString() });
  });

  router.get("/readyz", async (_req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    let redisOk = false;
    try {
      redisOk = (await redis.ping()) === "PONG";
    } catch {
      redisOk = false;
    }
    const ready = dbOk && redisOk;
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "degraded",
      checks: { database: dbOk, redis: redisOk },
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
