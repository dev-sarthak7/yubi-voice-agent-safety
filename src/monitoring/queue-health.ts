import type { Queue } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import type IORedis from "ioredis";
import type { EvaluationJobData } from "../queue/queues.js";

/**
 * Queue/worker health probes for the System Monitoring page.
 *
 * Reports live queue depth by state, worker counts, retry/failure counts, and
 * dead-letter depth. Everything is read from Redis (via BullMQ) and Postgres, so
 * the numbers reflect real state.
 */

export interface QueueHealth {
  redisReachable: boolean;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
  deadLetterCount: number;
  deadLetterUnreplayed: number;
}

export async function probeQueueHealth(
  queue: Queue<EvaluationJobData>,
  redis: IORedis,
  prisma: PrismaClient,
): Promise<QueueHealth> {
  let redisReachable = false;
  try {
    const pong = await redis.ping();
    redisReachable = pong === "PONG";
  } catch {
    redisReachable = false;
  }

  if (!redisReachable) {
    return {
      redisReachable: false,
      waiting: 0,
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
      paused: 0,
      deadLetterCount: 0,
      deadLetterUnreplayed: 0,
    };
  }

  const counts = await queue.getJobCounts("waiting", "active", "completed", "failed", "delayed", "paused");
  const [deadLetterCount, deadLetterUnreplayed] = await Promise.all([
    prisma.deadLetterJob.count(),
    prisma.deadLetterJob.count({ where: { replayedAt: null } }),
  ]);

  return {
    redisReachable: true,
    waiting: counts.waiting ?? 0,
    active: counts.active ?? 0,
    completed: counts.completed ?? 0,
    failed: counts.failed ?? 0,
    delayed: counts.delayed ?? 0,
    paused: counts.paused ?? 0,
    deadLetterCount,
    deadLetterUnreplayed,
  };
}

/**
 * Count workers currently registered against the queue. BullMQ keeps a registry
 * of worker instances in the queue's "workers" set in Redis; Queue#getWorkers()
 * reads it. If the queue is unreachable we report 0 rather than throwing.
 */
export async function workerCount(queue: Queue<EvaluationJobData>): Promise<number> {
  try {
    const workers = await queue.getWorkers();
    return workers.length;
  } catch {
    return 0;
  }
}
