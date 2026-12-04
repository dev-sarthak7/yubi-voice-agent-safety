import { Queue, QueueEvents, type JobsOptions } from "bullmq";
import type IORedis from "ioredis";
import type { AppConfig } from "../shared/config.js";

/**
 * Queue definitions.
 *
 * One primary queue (evaluation) plus one dead-letter queue (evaluation-dlq).
 * Job options encode: bounded attempts, exponential backoff, and retention of a
 * bounded history so operators can inspect failures without unbounded memory
 * growth.
 */

/**
 * Queue name. Overridable via QUEUE_NAME so a test run (or a second environment)
 * can use an isolated queue and never share jobs with a stray dev worker.
 * Read at call time (not module load) so config/env set later still applies.
 */
export function evaluationQueueName(): string {
  return process.env.QUEUE_NAME ?? "evaluation";
}

export interface EvaluationJobData {
  conversationId: string;
  callId: string;
  processingVersion: string;
  /** Set when the job is a manual replay from the DLQ, for provenance. */
  replayOf?: string;
}

export function defaultJobOptions(cfg: AppConfig): JobsOptions {
  return {
    attempts: cfg.QUEUE_MAX_ATTEMPTS,
    backoff: { type: "exponential", delay: cfg.QUEUE_BACKOFF_MS },
    removeOnComplete: { count: 1000 },
    removeOnFail: false, // keep failures visible; DLQ capture is separate
    // Idempotent job id: one job per (conversation, processingVersion). Submitting
    // the same logical job twice is a no-op at the queue layer too (invariant #1
    // belt-and-braces on top of the DB unique constraint).
  };
}

export function jobIdFor(conversationId: string, processingVersion: string): string {
  return `eval:${conversationId}:${processingVersion}`;
}

export function createEvaluationQueue(connection: IORedis, cfg: AppConfig): Queue<EvaluationJobData> {
  return new Queue<EvaluationJobData>(evaluationQueueName(), {
    connection,
    defaultJobOptions: defaultJobOptions(cfg),
  });
}

export function createQueueEvents(connection: IORedis): QueueEvents {
  return new QueueEvents(evaluationQueueName(), { connection });
}
