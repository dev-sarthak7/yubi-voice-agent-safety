import { describe, it, expect } from "vitest";
import { stableStringify, sha256, conversationContentHash } from "../../src/shared/hash.js";
import type { ConversationInput } from "../../src/shared/types.js";

describe("canonical hashing", () => {
  it("is invariant to object key ordering", () => {
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
  });

  it("is invariant to nested key ordering", () => {
    expect(stableStringify({ x: { a: 1, b: 2 } })).toBe(stableStringify({ x: { b: 2, a: 1 } }));
  });

  it("produces different hashes for different content", () => {
    expect(sha256("a")).not.toBe(sha256("b"));
  });

  const base: ConversationInput = {
    callId: "c",
    agentId: "a",
    customerRef: "r",
    startedAt: "2026-01-01T00:00:00Z",
    durationSec: 10,
    turns: [{ speaker: "AGENT", text: "hello" }],
  };

  it("content hash ignores the idempotencyKey", () => {
    const a = conversationContentHash(base);
    const b = conversationContentHash({ ...base, idempotencyKey: "key-1" });
    expect(a).toBe(b);
  });

  it("content hash changes when a turn changes", () => {
    const a = conversationContentHash(base);
    const b = conversationContentHash({ ...base, turns: [{ speaker: "AGENT", text: "goodbye" }] });
    expect(a).not.toBe(b);
  });
});
