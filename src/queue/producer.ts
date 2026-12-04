import type { Queue } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import type { EvaluationJobData } from "./queues.js";
import { jobIdFor } from "./queues.js";
import { getLogger } from "../shared/logger.js";

/**
 * Queue producer.
 *
 * Enqueue is idempotent by job id (eval:<conversationId>:<processingVersion>), so
 * even if the API or an operator enqueues the same logical job twice, BullMQ
 * deduplicates it. We also record the QUEUED state on the conversation as soon
 * as the job is accepted, so its processing state is always traceable
 * (invariant #2), even if the worker has not started yet.
 */

export class EvaluationProducer {
  private readonly logger = getLogger();
  constructor(
    private readonly queue: Queue<EvaluationJobData>,
    private readonly prisma: PrismaClient,
  ) {}

  async enqueue(data: EvaluationJobData): Promise<{ jobId: string; enqueued: boolean }> {
    const jobId = jobIdFor(data.conversationId, data.processingVersion);
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      // A completed/failed job with the same id blocks re-add; treat as no-op.
      if (state === "completed" || state === "active" || state === "waiting" || state === "delayed") {
        return { jobId, enqueued: false };
      }
      await existing.remove();
    }
    await this.queue.add("evaluate", data, { jobId });
    await this.prisma.conversation
      .update({ where: { id: data.conversationId }, data: { status: "QUEUED" } })
      .catch(() => {
        /* conversation may have been deleted; not fatal for enqueue */
      });
    this.logger.debug({ jobId, callId: data.callId }, "job enqueued");
    return { jobId, enqueued: true };
  }

  async enqueueBatch(items: EvaluationJobData[]): Promise<{ enqueued: number; skipped: number }> {
    let enqueued = 0;
    let skipped = 0;
    for (const item of items) {
      const res = await this.enqueue(item);
      if (res.enqueued) enqueued += 1;
      else skipped += 1;
    }
    return { enqueued, skipped };
  }
}
