import { createHash } from "node:crypto";
import type { ConversationInput } from "./types.js";

/**
 * Canonical, order-independent hashing.
 *
 * Used for:
 *  - Idempotency: two identical submissions must hash identically so the second
 *    is a no-op (invariant #12).
 *  - Content-integrity: if the same callId is resubmitted with *different*
 *    content we can detect and flag the conflict rather than silently overwriting.
 *
 * Object keys are sorted recursively so that a payload that differs only in key
 * ordering produces the same hash.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Hash the *semantic* content of a conversation (ignores idempotencyKey). */
export function conversationContentHash(input: ConversationInput): string {
  const canonical = {
    callId: input.callId,
    agentId: input.agentId,
    customerRef: input.customerRef,
    startedAt: input.startedAt,
    durationSec: input.durationSec,
    policyVersion: input.policyVersion ?? "v1",
    metadata: input.metadata ?? null,
    turns: input.turns.map((t) => ({ speaker: t.speaker, text: t.text, timestamp: t.timestamp ?? null })),
    events: (input.events ?? []).map((e) => ({ type: e.type, occurredAt: e.occurredAt ?? null, data: e.data ?? null })),
  };
  return sha256(stableStringify(canonical));
}
