import { Worker, type Job } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import { getConfig } from "../shared/config.js";
import { getLogger } from "../shared/logger.js";
import { createPrismaClient, disconnectPrisma } from "../database/client.js";
import { createRedisConnection } from "../queue/connection.js";
import { evaluationQueueName, createEvaluationQueue, type EvaluationJobData } from "../queue/queues.js";
import { processEvaluationJob } from "./processor.js";
import { attachDeadLetterHandler } from "./dlq.js";
import type { ContextualOptions } from "../evaluation/contextual/evaluator.js";
import { buildProvider } from "../evaluation/contextual/factory.js";

/**
 * Worker entry point.
 *
 * A standalone process (started separately from the API) that consumes the
 * evaluation queue. This is what allows API instances and workers to scale
 * independently. Concurrency is configurable via WORKER_CONCURRENCY.
 *
 * Graceful shutdown: on SIGTERM/SIGINT we stop accepting new jobs (worker.close)
 * and then disconnect Prisma, so in-flight jobs finish and no Postgres
 * connections leak.
 */

export interface WorkerHandle {
  worker: Worker<EvaluationJobData>;
  close: () => Promise<void>;
}

export function startWorker(opts?: {
  concurrency?: number;
  prisma?: PrismaClient;
  contextual?: Partial<ContextualOptions> & { enabled: boolean; provider?: ContextualOptions["provider"] };
}): WorkerHandle {
  const cfg = getConfig();
  const logger = getLogger().child({ component: "worker" });
  const prisma = opts?.prisma ?? createPrismaClient();

  let contextual = opts?.contextual;
  if (!contextual) {
    const built = buildProvider(cfg, (m) => logger.warn(m));
    contextual = {
      enabled: built.enabled,
      provider: built.provider,
      model: built.model,
      timeoutMs: cfg.AI_TIMEOUT_MS,
      maxRetries: cfg.AI_MAX_RETRIES,
    };
  }

  const connection = createRedisConnection(cfg);
  const worker = new Worker<EvaluationJobData>(
    evaluationQueueName(),
    async (job: Job<EvaluationJobData>) => {
      return processEvaluationJob(job, { prisma, cfg, contextual });
    },
    {
      connection,
      concurrency: opts?.concurrency ?? cfg.WORKER_CONCURRENCY,
      lockDuration: 60_000,
    },
  );

  worker.on("completed", (job, res) => {
    logger.debug({ jobId: job.id, status: (res as { status?: string })?.status }, "job completed");
  });
  worker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, "job failed");
  });
  worker.on("error", (err) => logger.error({ err: err.message }, "worker error"));

  const queue = createEvaluationQueue(connection, cfg);
  const dlqHandler = attachDeadLetterHandler({ prisma, queue });
  worker.on("failed", (job, err) => {
    void dlqHandler(job ? { jobId: String(job.id) } : undefined, err);
  });

  const close = async () => {
    logger.info("worker shutting down");
    await worker.close();
    await queue.close();
    connection.disconnect();
    if (!opts?.prisma) await disconnectPrisma();
  };

  return { worker, close };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const logger = getLogger();
  const handle = startWorker();
  logger.info({ concurrency: getConfig().WORKER_CONCURRENCY }, "worker started");
  const shutdown = async (sig: string) => {
    logger.info({ sig }, "received signal");
    await handle.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  // Never let an unhandled rejection or uncaught exception crash the worker
  // silently: log it. A thrown error inside a job is already caught by BullMQ
  // and retried; these guards cover everything outside the job lifecycle.
  process.on("unhandledRejection", (reason) => {
    logger.error({ reason: String(reason) }, "unhandled promise rejection in worker");
  });
  process.on("uncaughtException", (err) => {
    logger.error({ err: err.message }, "uncaught exception in worker");
  });
}
