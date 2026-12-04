import { z } from "zod";

/**
 * Ingestion validation schemas.
 *
 * These are strict: unknown top-level keys are rejected so that a malformed
 * payload cannot smuggle in unexpected fields. Constraints encode real limits
 * (max turns, max transcript size) so a single request cannot exhaust memory.
 */

export const MAX_TURNS = 2000;
export const MAX_TURN_CHARS = 20_000;
export const MAX_TOTAL_CHARS = 1_000_000;

const IsoDateTime = z
  .string()
  .min(1)
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: "must be a valid ISO-8601 date-time" });

export const TurnSchema = z
  .object({
    speaker: z.string().min(1).max(64),
    text: z.string().max(MAX_TURN_CHARS),
    timestamp: IsoDateTime.nullish(),
  })
  .strict();

export const CallEventSchema = z
  .object({
    type: z.string().min(1).max(64),
    occurredAt: IsoDateTime.nullish(),
    data: z.record(z.unknown()).nullish(),
  })
  .strict();

export const ConversationSchema = z
  .object({
    callId: z.string().min(1).max(128),
    agentId: z.string().min(1).max(128),
    customerRef: z.string().min(1).max(128),
    startedAt: IsoDateTime,
    durationSec: z.number().int().min(0).max(24 * 3600),
    policyVersion: z.string().min(1).max(32).optional(),
    metadata: z.record(z.unknown()).nullish(),
    turns: z.array(TurnSchema).max(MAX_TURNS),
    events: z.array(CallEventSchema).max(1000).optional(),
    idempotencyKey: z.string().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const total = val.turns.reduce((n, t) => n + t.text.length, 0);
    if (total > MAX_TOTAL_CHARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `total transcript length ${total} exceeds limit ${MAX_TOTAL_CHARS}`,
        path: ["turns"],
      });
    }
  });

export type ValidatedConversation = z.infer<typeof ConversationSchema>;

export const BatchSchema = z
  .object({
    conversations: z.array(ConversationSchema).min(1).max(1000),
  })
  .strict();

export function formatZodError(err: z.ZodError): unknown {
  return err.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code }));
}
