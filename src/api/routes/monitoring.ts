import { Router } from "express";
import type { Queue } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import type IORedis from "ioredis";
import type { StatsService } from "../../monitoring/stats.js";
import { probeQueueHealth, workerCount } from "../../monitoring/queue-health.js";
import type { EvaluationJobData } from "../../queue/queues.js";
import { listDeadLetters, replayDeadLetter } from "../../workers/dlq.js";
import { NotFoundError } from "../../shared/errors.js";

/**
 * Monitoring + analytics routes (Dashboard + System Monitoring pages).
 * All values are derived from live state - no hardcoded metrics.
 */

export function createMonitoringRouter(deps: {
  stats: StatsService;
  prisma: PrismaClient;
  queue: Queue<EvaluationJobData>;
  redis: IORedis;
}): Router {
  const router = Router();

  router.get("/dashboard", async (_req, res, next) => {
    try {
      res.json(await deps.stats.dashboard());
    } catch (err) {
      next(err);
    }
  });

  router.get("/analytics", async (_req, res, next) => {
    try {
      const [trend, severity, category, agents, unresolved] = await Promise.all([
        deps.stats.violationTrend(14),
        deps.stats.severityDistribution(),
        deps.stats.categoryDistribution(),
        deps.stats.agentRisk(10),
        deps.stats.unresolvedCritical(25),
      ]);
      res.json({ trend, severity, category, agents, unresolvedCritical: unresolved });
    } catch (err) {
      next(err);
    }
  });

  router.get("/queue", async (_req, res, next) => {
    try {
      const health = await probeQueueHealth(deps.queue, deps.redis, deps.prisma);
      const workers = await workerCount(deps.queue);
      res.json({ ...health, workers });
    } catch (err) {
      next(err);
    }
  });

  router.get("/dead-letters", async (req, res, next) => {
    try {
      const onlyUnreplayed = req.query.unreplayed === "true";
      res.json({ items: await listDeadLetters(deps.prisma, onlyUnreplayed) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/dead-letters/:id/replay", async (req, res, next) => {
    try {
      const newJobId = await replayDeadLetter({ prisma: deps.prisma, queue: deps.queue }, req.params.id);
      res.json({ replayed: true, newJobId });
    } catch (err) {
      if (err instanceof Error && err.message.includes("not found")) return next(new NotFoundError(err.message));
      next(err);
    }
  });

  return router;
}
