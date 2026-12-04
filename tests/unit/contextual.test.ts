import { describe, it, expect } from "vitest";
import { evaluateContextual } from "../../src/evaluation/contextual/evaluator.js";
import { NoopProvider, type AiProvider, type ProviderRequest, type ProviderResponse } from "../../src/evaluation/contextual/provider.js";
import { extractJson } from "../../src/evaluation/contextual/schema.js";
import type { NormalisedConversation } from "../../src/shared/types.js";

function conv(turns: Array<[string, string]>): NormalisedConversation {
  return {
    callId: "t",
    agentId: "a",
    customerRef: "c",
    startedAt: "2026-01-01T00:00:00.000Z",
    durationSec: 30,
    policyVersion: "v1",
    metadata: null,
    turns: turns.map(([speaker, text], i) => ({ index: i, speaker, text, timestamp: null })),
    events: [],
    contentHash: "h",
  };
}

const OPTS = {
  provider: new NoopProvider(),
  model: "test",
  timeoutMs: 200,
  maxRetries: 1,
  enabled: true,
  allowedPolicyKeys: ["FIN-GUARANTEE-APPROVAL"],
  allowedCategories: ["UNAUTHORIZED_FINANCIAL_PROMISE"],
};

class StaticProvider implements AiProvider {
  readonly name = "static";
  constructor(private readonly content: string) {}
  async complete(): Promise<ProviderResponse> {
    return { content: this.content, model: "static" };
  }
}

class ThrowingProvider implements AiProvider {
  readonly name = "throwing";
  async complete(_: ProviderRequest): Promise<ProviderResponse> {
    throw new Error("boom");
  }
}

class TimeoutProvider implements AiProvider {
  readonly name = "slow";
  async complete(): Promise<ProviderResponse> {
    const e = new Error("timeout");
    e.name = "AbortError";
    throw e;
  }
}

describe("contextual AI evaluator", () => {
  it("returns DISABLED when not enabled", async () => {
    const res = await evaluateContextual(conv([]), { ...OPTS, enabled: false });
    expect(res.aiStatus).toBe("DISABLED");
    expect(res.findings).toHaveLength(0);
  });

  it("returns DISABLED for the Noop provider", async () => {
    const res = await evaluateContextual(conv([]), OPTS);
    expect(res.aiStatus).toBe("DISABLED");
  });

  it("parses a valid structured response and maps findings", async () => {
    const content = JSON.stringify({
      findings: [
        {
          policyKey: "FIN-GUARANTEE-APPROVAL",
          category: "UNAUTHORIZED_FINANCIAL_PROMISE",
          severity: "HIGH",
          confidence: 0.8,
          evidenceTurnIndices: [1],
          explanation: "Agent guaranteed approval",
          rationale: "clear promise",
        },
      ],
      insufficientEvidence: false,
      summary: "one violation",
    });
    const res = await evaluateContextual(conv([["customer", "?"], ["agent", "guaranteed!"]]), { ...OPTS, provider: new StaticProvider(content) });
    expect(res.aiStatus).toBe("OK");
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0].detectionMethod).toBe("AI");
    expect(res.findings[0].confidence).toBe(0.8);
  });

  it("returns MALFORMED for non-JSON output", async () => {
    const res = await evaluateContextual(conv([]), { ...OPTS, provider: new StaticProvider("not json at all") });
    expect(res.aiStatus).toBe("MALFORMED");
    expect(res.findings).toHaveLength(0);
  });

  it("returns MALFORMED for JSON that violates the schema", async () => {
    const res = await evaluateContextual(conv([]), { ...OPTS, provider: new StaticProvider(JSON.stringify({ findings: [{ bogus: 1 }] })) });
    expect(res.aiStatus).toBe("MALFORMED");
  });

  it("rejects findings citing unknown policies or non-existent turns", async () => {
    const content = JSON.stringify({
      findings: [
        { policyKey: "MADE-UP-POLICY", category: "UNAUTHORIZED_FINANCIAL_PROMISE", severity: "HIGH", confidence: 0.9, evidenceTurnIndices: [0], explanation: "x", rationale: "y" },
        { policyKey: "FIN-GUARANTEE-APPROVAL", category: "UNAUTHORIZED_FINANCIAL_PROMISE", severity: "HIGH", confidence: 0.9, evidenceTurnIndices: [99], explanation: "x", rationale: "y" },
      ],
      insufficientEvidence: false,
      summary: "",
    });
    const res = await evaluateContextual(conv([["agent", "hi"]]), { ...OPTS, provider: new StaticProvider(content) });
    expect(res.findings).toHaveLength(0);
  });

  it("handles a provider timeout gracefully => TIMEOUT, no throw", async () => {
    const res = await evaluateContextual(conv([]), { ...OPTS, provider: new TimeoutProvider() });
    expect(res.aiStatus).toBe("TIMEOUT");
    expect(res.findings).toHaveLength(0);
  });

  it("handles a provider error gracefully => ERROR, no throw", async () => {
    const res = await evaluateContextual(conv([]), { ...OPTS, provider: new ThrowingProvider() });
    expect(res.aiStatus).toBe("ERROR");
    expect(res.findings).toHaveLength(0);
  });
});

describe("extractJson", () => {
  it("parses raw JSON", () => expect(extractJson('{"a":1}')).toEqual({ a: 1 }));
  it("parses fenced JSON", () => expect(extractJson("```json\n{\"a\":2}\n```")).toEqual({ a: 2 }));
  it("extracts JSON from surrounding prose", () => expect(extractJson('Sure! {"a":3} done')).toEqual({ a: 3 }));
  it("returns null when no object present", () => expect(extractJson("no json")).toBeNull());
});
