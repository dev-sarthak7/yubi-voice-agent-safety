import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";

/**
 * Idempotency ledger (invariants #11, #12).
 *
 * The API accepts an optional Idempotency-Key header (or idempotencyKey field in
 * the body). The first successful request stores the key together with a hash of
 * the request body and the response it produced. A replay with the SAME key and
 * SAME body returns the stored response; a replay with the SAME key but a
 * DIFFERENT body is rejected as a conflict (this prevents a client from
 * accidentally corrupting state with a reused key).
 */

export interface IdempotencyRecord {
  key: string;
  requestHash: string;
  conversationId: string | null;
  response: unknown;
}

export class IdempotencyRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(key: string, scope: string): Promise<IdempotencyRecord | null> {
    const row = await this.prisma.idempotencyKey.findUnique({
      where: { key: `${scope}:${key}` },
    });
    if (!row) return null;
    return { key: row.key, requestHash: row.requestHash, conversationId: row.conversationId, response: row.response };
  }

  /**
   * Atomically claim a key. Returns { claimed: true } if this caller won, or the
   * existing record if another request already claimed it.
   */
  async claim(
    key: string,
    scope: string,
    requestHash: string,
    conversationId: string | null,
    response: unknown,
  ): Promise<{ claimed: boolean; existing: IdempotencyRecord | null }> {
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          key: `${scope}:${key}`,
          scope,
          requestHash,
          conversationId,
          response: response as Prisma.InputJsonValue,
        },
      });
      return { claimed: true, existing: null };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const existing = await this.get(key, scope);
        return { claimed: false, existing };
      }
      throw err;
    }
  }
}
