import { ConversationRepository } from "../database/repositories/conversation-repo.js";
import { IdempotencyRepository } from "../database/repositories/idempotency-repo.js";
import {
  ConversationSchema,
  BatchSchema,
  formatZodError,
} from "./validation.js";
import { conversationContentHash, stableStringify, sha256 } from "../shared/hash.js";
import { ValidationError, ConflictError } from "../shared/errors.js";
import { getLogger } from "../shared/logger.js";

/**
 * Conversation ingestion service.
 *
 * Responsible for validating, normalising, de-duplicating, and persisting
 * conversations, then handing off to the queue. It is deliberately synchronous
 * about *acceptance* (the API must return a well-defined status) but never runs
 * evaluation inline - that is the worker's job.
 */

export function normalise(input) {
  return {
    callId: input.callId,
    agentId: input.agentId,
    customerRef: input.customerRef,
    startedAt: input.startedAt,
    durationSec: input.durationSec,
    policyVersion: input.policyVersion ?? "v1",
    metadata: input.metadata ?? null,
    turns: input.turns.map((t, i) => ({
      index: i,
      speaker: t.speaker,
      text: t.text,
      timestamp: t.timestamp ?? null,
    })),
    events: (input.events ?? []).map((e) => ({
      type: e.type,
      occurredAt: e.occurredAt ?? input.startedAt,
      data: e.data ?? null,
    })),
    contentHash: conversationContentHash(input),
  };
}

export class IngestionService {
  constructor(prisma) {
    this.prisma = prisma;
    this.convRepo = new ConversationRepository(prisma);
    this.idemRepo = new IdempotencyRepository(prisma);
    this.logger = getLogger();
  }

  /** Validate a single raw payload; throws ValidationError on failure. */
  validateOne(raw) {
    const parsed = ConversationSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Conversation payload failed validation", formatZodError(parsed.error));
    }
    return parsed.data;
  }

  /**
   * Ingest a single conversation. idempotencyKey (from header) takes precedence
   * over the body field.
   */
  async ingestOne(raw, idempotencyKey) {
    const body = { ...raw };
    const bodyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;
    const key = idempotencyKey ?? bodyKey;
    const validated = this.validateOne(body);
    const requestHash = sha256(stableStringify(validated));

    // Idempotency check FIRST so a replay is a pure read.
    if (key) {
      const existing = await this.idemRepo.get(key, "ingest");
      if (existing) {
        if (existing.requestHash !== requestHash) {
          // Same key, different body: this is a client error, not a validation
          // failure of the payload itself. 409 makes the semantics explicit.
          throw new ConflictError("Idempotency key reused with a different payload", { key });
        }
        this.logger.info({ key }, "idempotent replay served from ledger");
        return {
          outcome: {
            callId: validated.callId,
            conversationId: existing.conversationId ?? "",
            created: false,
            duplicate: true,
            contentConflict: false,
            status: "REPLAYED",
          },
          replayedResponse: existing.response,
        };
      }
    }

    const conv = normalise(validated);
    const result = await this.convRepo.persist({
      callId: conv.callId,
      agentId: conv.agentId,
      customerRef: conv.customerRef,
      startedAt: new Date(conv.startedAt),
      durationSec: conv.durationSec,
      policyVersion: conv.policyVersion,
      contentHash: conv.contentHash,
      metadata: conv.metadata,
      turns: conv.turns.map((t) => ({
        index: t.index,
        speaker: t.speaker,
        text: t.text,
        timestamp: t.timestamp ? new Date(t.timestamp) : null,
      })),
      events: conv.events.map((e) => ({
        type: e.type,
        occurredAt: new Date(e.occurredAt),
        data: e.data,
      })),
    });

    const outcome = {
      callId: conv.callId,
      conversationId: result.conversationId,
      created: result.created,
      duplicate: !result.created,
      contentConflict: result.contentConflict,
      status: result.created ? "RECEIVED" : "DUPLICATE",
    };

    if (key && result.created) {
      await this.idemRepo.claim(key, "ingest", requestHash, result.conversationId, outcome);
    }

    return { outcome };
  }

  async ingestBatch(raw) {
    const parsed = BatchSchema.safeParse(raw);
    if (parsed.success) {
      return this.#ingestValidatedList(parsed.data.conversations);
    }
    // Fall back to per-item validation to produce precise, per-index errors.
    const conversations = Array.isArray(raw?.conversations) ? raw.conversations : null;
    if (!conversations) {
      throw new ValidationError("Batch payload failed validation", formatZodError(parsed.error));
    }
    return this.#ingestValidatedList(conversations);
  }

  async #ingestValidatedList(items) {
    const accepted = [];
    const rejected = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const { outcome } = await this.ingestOne(items[i]);
        accepted.push(outcome);
      } catch (err) {
        const errors = err instanceof ValidationError ? err.details ?? err.message : err.message;
        const callId = items[i]?.callId;
        rejected.push({ index: i, callId, errors });
      }
    }
    return {
      accepted,
      rejected,
      totalAccepted: accepted.filter((a) => a.created).length,
      totalRejected: rejected.length,
      totalDuplicate: accepted.filter((a) => !a.created).length,
    };
  }

  get conversationRepository() {
    return this.convRepo;
  }
}
