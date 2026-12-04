import { describe, it, expect } from "vitest";
import { ConversationSchema, BatchSchema } from "../../src/ingestion/validation.js";

/**
 * Input validation tests (requiremet: invalid payload rejection, malformed
 * payload handling, boundary limits).
 */

const valid = {
  callId: "c-1",
  agentId: "a-1",
  customerRef: "cust-1",
  startedAt: "2026-01-01T00:00:00.000Z",
  durationSec: 60,
  turns: [{ speaker: "AGENT", text: "hello" }],
};

describe("ConversationSchema", () => {
  it("accepts a valid conversation", () => {
    expect(ConversationSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a missing callId", () => {
    const { callId, ...rest } = valid;
    expect(ConversationSchema.safeParse(rest).success).toBe(false);
  });

  it("rejects a non-array turns field", () => {
    expect(ConversationSchema.safeParse({ ...valid, turns: "nope" }).success).toBe(false);
  });

  it("rejects an invalid startedAt", () => {
    expect(ConversationSchema.safeParse({ ...valid, startedAt: "not-a-date" }).success).toBe(false);
  });

  it("rejects negative duration", () => {
    expect(ConversationSchema.safeParse({ ...valid, durationSec: -1 }).success).toBe(false);
  });

  it("rejects unknown top-level keys (strict)", () => {
    expect(ConversationSchema.safeParse({ ...valid, sneaky: true }).success).toBe(false);
  });

  it("allows an empty transcript (agent said nothing)", () => {
    expect(ConversationSchema.safeParse({ ...valid, turns: [] }).success).toBe(true);
  });

  it("rejects total transcript beyond the configured limit", () => {
    const turns = Array.from({ length: 100 }, () => ({ speaker: "AGENT", text: "x".repeat(20000) }));
    const res = ConversationSchema.safeParse({ ...valid, turns });
    expect(res.success).toBe(false);
  });
});

describe("BatchSchema", () => {
  it("accepts a batch of valid conversations", () => {
    expect(BatchSchema.safeParse({ conversations: [valid] }).success).toBe(true);
  });
  it("rejects an empty batch", () => {
    expect(BatchSchema.safeParse({ conversations: [] }).success).toBe(false);
  });
});
