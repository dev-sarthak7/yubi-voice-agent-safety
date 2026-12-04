import type { Queue, Job } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import type { EvaluationJobData } from "../queue/queues.js";
import { getLogger } from "../shared/logger.js";

/**
 * Dead-letter handling (invariant #8: queue failures must be recoverable).
 *
 * When a job exhausts its retry budget, BullMQ emits a "failed" event with
 * attemptsMade >= attempts. We persist a DeadLetterJob row capturing the payload
 * and error, and mark the conversation DEAD_LETTER. Replay is a first-class
 * operation: replayDeadLetter(id) re-enqueues the original payload and records
 * replayJobId so the chain of custody is preserved.
 */

export interface DlqDeps {
  prisma: PrismaClient;
  queue: Queue<EvaluationJobData>;
}

export function attachDeadLetterHandler(deps: DlqDeps): (job: { jobId: string } | undefined, err: Error) => void {
  const logger = getLogger().child({ component: "dlq" });
  return (job, err) => {
    void (async () => {
      try {
        if (!job) return;
        const full = await deps.queue.getJob(job.jobId);
        if (!full) return;
        const attempts = full.attemptsMade;
        const maxAttempts = full.opts.attempts ?? 1;
        if (attempts < maxAttempts) return; // will still retry; not dead yet

        await deps.prisma.deadLetterJob
          .create({
            data: {
              jobId: String(full.id),
              queue: deps.queue.name,
              payload: full.data as unknown as object,
              error: err.message.slice(0, 2000),
              attemptsMade: attempts,
            },
          })
          .catch((e) => logger.error({ e: (e as Error).message }, "failed writing DLQ row"));

        await deps.prisma.conversation
          .update({ where: { id: full.data.conversationId }, data: { status: "DEAD_LETTER" } })
          .catch(() => {});

        logger.warn({ jobId: full.id, attempts, callId: full.data.callId }, "job moved to dead-letter");
      } catch (e) {
        logger.error({ e: (e as Error).message }, "DLQ handler itself failed");
      }
    })();
  };
}

/** Replay a dead-lettered job. Returns the new job id. */
export async function replayDeadLetter(deps: DlqDeps, deadLetterId: string): Promise<string> {
  const row = await deps.prisma.deadLetterJob.findUnique({ where: { id: deadLetterId } });
  if (!row) throw new Error(`dead-letter ${deadLetterId} not found`);
  const data = row.payload as unknown as EvaluationJobData;
  const newJob = await deps.queue.add("evaluate", { ...data, replayOf: row.jobId }, {});
  await deps.prisma.deadLetterJob.update({
    where: { id: deadLetterId },
    data: { replayedAt: new Date(), replayJobId: String(newJob.id) },
  });
  await deps.prisma.conversation
    .update({ where: { id: data.conversationId }, data: { status: "QUEUED" } })
    .catch(() => {});
  return String(newJob.id);
}

export async function listDeadLetters(prisma: PrismaClient, onlyUnreplayed = false) {
  return prisma.deadLetterJob.findMany({
    where: onlyUnreplayed ? { replayedAt: null } : undefined,
    orderBy: { failedAt: "desc" },
    take: 200,
  });
}
