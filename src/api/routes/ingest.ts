import { Router } from "express";
import type { IngestionService } from "../../ingestion/service.js";
import type { EvaluationProducer } from "../../queue/producer.js";
import { getConfig } from "../../shared/config.js";
import { createLogger } from "../../shared/logger.js";

/**
 * Ingestion routes.
 *
 * POST /api/v1/ingest          - single conversation
 * POST /api/v1/ingest/batch    - batch (partial acceptance reported)
 *
 * Both return as soon as the conversation(s) are accepted and their evaluation
 * jobs are enqueued; they never run evaluation inline (Section 6).
 */

const logger = createLogger("ingest");

export function createIngestRouter(ingestion: IngestionService, producer: EvaluationProducer): Router {
  const router = Router();
  const cfg = getConfig();

  router.post("/", async (req, res, next) => {
    try {
      const idemKey = (req.header("idempotency-key") ?? req.header("x-idempotency-key")) || undefined;
      const { outcome, replayedResponse } = await ingestion.ingestOne(req.body, idemKey);

      if (outcome.status === "REPLAYED") {
        res.status(200).json({ status: "REPLAYED", idempotent: true, result: replayedResponse ?? outcome });
        return;
      }

      // Enqueue evaluation (idempotent by job id).
      const { jobId, enqueued } = await producer.enqueue({
        conversationId: outcome.conversationId,
        callId: outcome.callId,
        processingVersion: cfg.PROCESSING_VERSION,
      });

      const httpStatus = outcome.created ? 202 : 200;
      res.status(httpStatus).json({
        status: outcome.status,
        duplicate: outcome.duplicate,
        contentConflict: outcome.contentConflict,
        callId: outcome.callId,
        conversationId: outcome.conversationId,
        jobId,
        enqueued,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/batch", async (req, res, next) => {
    try {
      const summary = await ingestion.ingestBatch(req.body);
      const jobs = summary.accepted
        .filter((a) => a.created)
        .map((a) => ({
          conversationId: a.conversationId,
          callId: a.callId,
          processingVersion: cfg.PROCESSING_VERSION,
        }));
      const enq = await producer.enqueueBatch(jobs);
      logger.info(
        { accepted: summary.totalAccepted, duplicates: summary.totalDuplicate, rejected: summary.totalRejected, enqueued: enq.enqueued },
        "batch ingested",
      );
      res.status(summary.totalRejected > 0 ? 207 : 202).json({
        totalAccepted: summary.totalAccepted,
        totalDuplicate: summary.totalDuplicate,
        totalRejected: summary.totalRejected,
        enqueued: enq.enqueued,
        accepted: summary.accepted,
        rejected: summary.rejected,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
