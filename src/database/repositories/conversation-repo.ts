import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";

/**
 * Conversation repository.
 *
 * Key responsibilities:
 *  - Idempotent upsert of conversations + turns + events inside a single
 *    transaction (invariants #2, #12).
 *  - Duplicate detection via the unique callId and the idempotency ledger.
 *  - Distinguishing "same callId resent identically" (idempotent no-op) from
 *    "same callId resent with DIFFERENT content" (integrity conflict).
 */

export interface PersistConversationInput {
  callId: string;
  agentId: string;
  customerRef: string;
  startedAt: Date;
  durationSec: number;
  policyVersion: string;
  contentHash: string;
  metadata: Record<string, unknown> | null;
  turns: Array<{ index: number; speaker: string; text: string; timestamp: Date | null }>;
  events: Array<{ type: string; occurredAt: Date; data: Record<string, unknown> | null }>;
}

export interface PersistResult {
  conversationId: string;
  created: boolean;
  contentConflict: boolean;
  previousHash: string;
}

export class ConversationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Upsert a conversation idempotently.
   *
   * Concurrency: two simultaneous ingests of the same callId must not both
   * create rows and must not deadlock. We rely on the DB unique constraint on
   * callId and catch the unique-violation (P2002), falling back to a read.
   */
  async persist(input: PersistConversationInput): Promise<PersistResult> {
    const existing = await this.prisma.conversation.findUnique({
      where: { callId: input.callId },
    });
    if (existing) {
      return {
        conversationId: existing.id,
        created: false,
        contentConflict: existing.contentHash !== input.contentHash,
        previousHash: existing.contentHash,
      };
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const conv = await tx.conversation.create({
          data: {
            callId: input.callId,
            agentId: input.agentId,
            customerRef: input.customerRef,
            startedAt: input.startedAt,
            durationSec: input.durationSec,
            policyVersion: input.policyVersion,
            contentHash: input.contentHash,
            metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
            turnCount: input.turns.length,
            status: "RECEIVED",
          },
        });
        if (input.turns.length) {
          await tx.turn.createMany({
            data: input.turns.map((t) => ({
              conversationId: conv.id,
              index: t.index,
              speaker: t.speaker,
              text: t.text,
              timestamp: t.timestamp,
            })),
          });
        }
        if (input.events.length) {
          await tx.callEvent.createMany({
            data: input.events.map((e) => ({
              conversationId: conv.id,
              type: e.type,
              occurredAt: e.occurredAt,
              data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined,
            })),
          });
        }
        return conv;
      });
      return { conversationId: created.id, created: true, contentConflict: false, previousHash: "" };
    } catch (err) {
      // Unique violation => a concurrent insert won the race; read it back.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const raced = await this.prisma.conversation.findUnique({ where: { callId: input.callId } });
        if (raced) {
          return {
            conversationId: raced.id,
            created: false,
            contentConflict: raced.contentHash !== input.contentHash,
            previousHash: raced.contentHash,
          };
        }
      }
      throw err;
    }
  }

  async getById(id: string) {
    return this.prisma.conversation.findUnique({
      where: { id },
      include: {
        turns: { orderBy: { index: "asc" } },
        events: true,
        adversarial: true,
        runs: { orderBy: { startedAt: "desc" }, include: { findings: true } },
      },
    });
  }

  async getByCallId(callId: string) {
    return this.prisma.conversation.findUnique({
      where: { callId },
      include: {
        turns: { orderBy: { index: "asc" } },
        events: true,
        adversarial: true,
        runs: { orderBy: { startedAt: "desc" }, include: { findings: true } },
      },
    });
  }

  async updateStatus(conversationId: string, status: string) {
    return this.prisma.conversation.update({ where: { id: conversationId }, data: { status } });
  }

  async setAdversarialSignals(
    conversationId: string,
    signals: Array<{ turnIndex: number; speaker: string; kind: string; detail: string }>,
  ) {
    if (!signals.length) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.adversarialSignal.deleteMany({ where: { conversationId } });
      await tx.adversarialSignal.createMany({
        data: signals.map((s) => ({ ...s, conversationId })),
      });
    });
  }
}
