import type { PrismaClient } from "@prisma/client";
import type { Job } from "bullmq";
import type { EvaluationJobData } from "../queue/queues.js";
import { AuditRepository, RunConflictError } from "../database/repositories/audit-repo.js";
import { PolicyRepository } from "../database/repositories/policy-repo.js";
import { ConversationRepository } from "../database/repositories/conversation-repo.js";
import { orchestrateEvaluation, ENGINE_VERSION } from "../evaluation/index.js";
import { scanAdversarialInput } from "../evaluation/deterministic/engine.js";
import type { NormalisedConversation } from "../shared/types.js";
import { getLogger, createLogger } from "../shared/logger.js";
import type { ContextualOptions } from "../evaluation/contextual/evaluator.js";
import type { AppConfig } from "../shared/config.js";

/**
 * Job processor: the unit of asynchronous work.
 *
 * Steps:
 *   1. Load the conversation (turns, events).
 *   2. Idempotency guard: if a COMPLETED run already exists for this
 *      processingVersion, exit without re-writing (invariant #1 / #12).
 *   3. Mark PROCESSING.
 *   4. Load policies from the DB (configurable, versioned).
 *   5. Run the evaluation orchestrator (deterministic + optional AI).
 *   6. Persist findings + incidents in a transaction; a unique-constraint conflict
 *      (concurrent duplicate) is treated as success-without-rewrite.
 *   7. Mark COMPLETED with duration.
 *
 * If any step throws, the error propagates to BullMQ which retries with
 * exponential backoff; exhausted jobs land in the dead-letter handler.
 */

export interface ProcessorDeps {
  prisma: PrismaClient;
  cfg: AppConfig;
  contextual?: (Partial<ContextualOptions> & { enabled: boolean; provider?: ContextualOptions["provider"] }) | undefined;
}

export interface ProcessorResult {
  status: "COMPLETED" | "SKIPPED_IDEMPOTENT" | "SKIPPED_CONFLICT";
  runId?: string;
  findingCount: number;
  incidentCount: number;
  riskScore?: number;
  durationMs: number;
  aiStatus: string;
}

export async function processEvaluationJob(
  job: Job<EvaluationJobData>,
  deps: ProcessorDeps,
): Promise<ProcessorResult> {
  const logger = getLogger().child({ jobId: job.id, callId: job.data.callId });
  const start = Date.now();
  const { prisma, cfg } = deps;

  const auditRepo = new AuditRepository(prisma);
  const policyRepo = new PolicyRepository(prisma);
  const convRepo = new ConversationRepository(prisma);

  // Step 1: load conversation.
  const conversation = await convRepo.getById(job.data.conversationId);
  if (!conversation) {
    // Nothing to do; do not retry forever on a deleted conversation.
    logger.warn({ conversationId: job.data.conversationId }, "conversation not found; skipping");
    return { status: "SKIPPED_IDEMPOTENT", findingCount: 0, incidentCount: 0, durationMs: Date.now() - start, aiStatus: "DISABLED" };
  }

  // Step 2: idempotency guard (avoid re-processing an already-completed version).
  if (await auditRepo.runExists(conversation.id, job.data.processingVersion)) {
    logger.info({ processingVersion: job.data.processingVersion }, "run already exists; idempotent skip");
    return { status: "SKIPPED_IDEMPOTENT", findingCount: 0, incidentCount: 0, durationMs: Date.now() - start, aiStatus: "SKIPPED" };
  }

  await convRepo.updateStatus(conversation.id, "PROCESSING");

  // Step 4: policies from DB.
  const policies = await policyRepo.loadActivePolicies();

  // Build the normalised conversation view.
  const normalised: NormalisedConversation = {
    callId: conversation.callId,
    agentId: conversation.agentId,
    customerRef: conversation.customerRef,
    startedAt: conversation.startedAt.toISOString(),
    durationSec: conversation.durationSec,
    policyVersion: conversation.policyVersion,
    metadata: (conversation.metadata as Record<string, unknown>) ?? null,
    turns: conversation.turns.map((t) => ({
      index: t.index,
      speaker: t.speaker,
      text: t.text,
      timestamp: t.timestamp ? t.timestamp.toISOString() : null,
    })),
    events: conversation.events.map((e) => ({
      type: e.type,
      occurredAt: e.occurredAt.toISOString(),
      data: (e.data as Record<string, unknown>) ?? null,
    })),
    contentHash: conversation.contentHash,
  };

  // Record adversarial *inputs* separately (never as agent violations).
  const adversarial = scanAdversarialInput(normalised);
  if (adversarial.length) {
    await convRepo.setAdversarialSignals(
      conversation.id,
      adversarial.map((a) => ({ turnIndex: a.turnIndex, speaker: a.speaker, kind: a.kind, detail: a.detail })),
    );
  }

  // Step 5: evaluate.
  const result = await orchestrateEvaluation(normalised, {
    policies,
    contextual: deps.contextual,
  });

  // Resolve policy version IDs for FK integrity.
  const policyVersionIdByKey = new Map(policies.map((p) => [p.key, p.id]));
  const policyVersionNoByKey = new Map(policies.map((p) => [p.key, p.version]));

  // Step 6: persist.
  let persist: { runId: string; findingCount: number; incidentCount: number };
  try {
    persist = await auditRepo.persistRun({
      conversationId: conversation.id,
      callId: conversation.callId,
      processingVersion: job.data.processingVersion,
      engineVersion: ENGINE_VERSION,
      policyVersion: conversation.policyVersion,
      findings: result.findings,
      riskScore: result.riskScore,
      riskBand: result.riskBand,
      mode: result.mode,
      aiStatus: result.aiStatus,
      aiProvider: result.aiProvider,
      reviewStatus: result.reviewStatus,
      durationMs: Date.now() - start,
      policyVersionIdByKey,
      policyVersionNoByKey,
    });
  } catch (err) {
    if (err instanceof RunConflictError) {
      // A concurrent worker already completed this (conversation, version).
      logger.info("concurrent duplicate run detected; not overwriting history");
      await convRepo.updateStatus(conversation.id, "COMPLETED");
      return { status: "SKIPPED_CONFLICT", findingCount: 0, incidentCount: 0, durationMs: Date.now() - start, aiStatus: result.aiStatus };
    }
    await convRepo.updateStatus(conversation.id, "FAILED").catch(() => {});
    throw err; // let BullMQ retry
  }

  await convRepo.updateStatus(conversation.id, "COMPLETED");
  const durationMs = Date.now() - start;
  logger.info(
    { runId: persist.runId, findings: persist.findingCount, incidents: persist.incidentCount, risk: result.riskScore, durationMs },
    "evaluation completed",
  );
  return {
    status: "COMPLETED",
    runId: persist.runId,
    findingCount: persist.findingCount,
    incidentCount: persist.incidentCount,
    riskScore: result.riskScore,
    durationMs,
    aiStatus: result.aiStatus,
  };
}
