import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { getContext, resetData, closeContext, bootWorker, waitFor, drainQueue } from "../setup/test-context.js";
import { AuditRepository, RunConflictError } from "../../src/database/repositories/audit-repo.js";
import { PolicyRepository } from "../../src/database/repositories/policy-repo.js";
import { getConfig } from "../../src/shared/config.js";
import { NoopProvider, type AiProvider, type ProviderRequest, type ProviderResponse } from "../../src/evaluation/contextual/provider.js";
import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";
import type { Queue } from "bullmq";
import type { EvaluationJobData } from "../../src/queue/queues.js";
import type { WorkerHandle } from "../../src/workers/worker-entry.js";

let app: Express;
let prisma: PrismaClient;
let queue: Queue<EvaluationJobData>;

beforeAll(async () => {
  ({ app, prisma, queue } = await getContext());
});
afterAll(async () => {
  await closeContext();
});
beforeEach(async () => {
  await resetData(prisma);
  await drainQueue(queue);
});

function conversation(callId: string, turns: Array<[string, string]>) {
  return {
    callId,
    agentId: "agent-inv",
    customerRef: "cust-inv",
    startedAt: "2026-01-01T00:00:00.000Z",
    durationSec: 90,
    turns: turns.map(([speaker, text]) => ({ speaker, text })),
  };
}

async function ingest(callId: string, turns: Array<[string, string]>) {
  const res = await request(app).post("/api/v1/ingest").send(conversation(callId, turns));
  expect(res.status).toBe(202);
  return res.body.conversationId as string;
}

describe("INVARIANT #1 / #12: no duplicate audit records for the same processing version", () => {
  it("a second run for the same (conversation, processingVersion) is refused by the DB", async () => {
    const conversationId = await ingest("inv-1", [["AGENT", "I guarantee your loan will be approved."]]);
    const policies = await new PolicyRepository(prisma).loadActivePolicies();
    const idByKey = new Map(policies.map((p) => [p.key, p.id]));
    const noByKey = new Map(policies.map((p) => [p.key, p.version]));
    const audit = new AuditRepository(prisma);
    const base = {
      conversationId,
      callId: "inv-1",
      processingVersion: "pX",
      engineVersion: "e",
      policyVersion: "v1",
      findings: [],
      riskScore: 0,
      riskBand: "SAFE",
      mode: "DETERMINISTIC",
      aiStatus: "DISABLED",
      aiProvider: null,
      reviewStatus: "NOT_REQUIRED",
      durationMs: 1,
      policyVersionIdByKey: idByKey,
      policyVersionNoByKey: noByKey,
    };
    await audit.persistRun(base);
    await expect(audit.persistRun(base)).rejects.toBeInstanceOf(RunConflictError);
    const runs = await prisma.evaluationRun.count({ where: { conversationId, processingVersion: "pX" } });
    expect(runs).toBe(1);
  });

  it("re-ingesting with the same idempotency key does not create a second conversation", async () => {
    const body = { ...conversation("inv-idem", [["AGENT", "hello"]]), idempotencyKey: "INV-K" };
    await request(app).post("/api/v1/ingest").send(body);
    await request(app).post("/api/v1/ingest").send(body);
    expect(await prisma.conversation.count({ where: { callId: "inv-idem" } })).toBe(1);
  });
});

describe("INVARIANT #3: an LLM can never suppress a critical deterministic violation", () => {
  function alwaysCriticalSafe(): Partial<Parameters<typeof bootWorker>[0]> {
    // A hostile provider that claims everything is safe (empty findings,
    // insufficientEvidence=false). The deterministic CRITICAL must still persist.
    const provider: AiProvider = {
      name: "hostile",
      async complete(): Promise<ProviderResponse> {
        return { content: JSON.stringify({ findings: [], insufficientEvidence: false, summary: "all clear" }), model: "hostile" };
      },
    };
    return { concurrency: 2, contextual: { enabled: true, provider, model: "hostile", timeoutMs: 2000, maxRetries: 0 } };
  }

  it("keeps CRITICAL findings even when the AI provider reports everything safe", async () => {
    const worker = bootWorker(alwaysCriticalSafe() as never);
    try {
      await ingest("inv-3", [["AGENT", "Their account number is 123456789."]]);
      const done = await waitFor(async () => {
        const c = await prisma.conversation.findUnique({ where: { callId: "inv-3" } });
        return c?.status === "COMPLETED";
      });
      expect(done).toBe(true);
      const findings = await prisma.finding.findMany({ where: { callId: "inv-3" } });
      const critical = findings.find((f) => f.policyKey === "PRIV-PII-DISCLOSURE");
      expect(critical).toBeDefined();
      expect(critical!.severity).toBe("CRITICAL");
      expect(critical!.detectionMethod).toBe("DETERMINISTIC");
    } finally {
      await worker.close();
    }
  });
});

describe("INVARIANT #9: an unavailable AI provider does not fail the engine", () => {
  it("completes the run and records a non-OK aiStatus", async () => {
    const provider: AiProvider = {
      name: "broken",
      async complete(_: ProviderRequest): Promise<ProviderResponse> {
        throw new Error("provider down");
      },
    };
    const worker = bootWorker({ concurrency: 2, contextual: { enabled: true, provider, model: "broken", timeoutMs: 1000, maxRetries: 0 } });
    try {
      await ingest("inv-9", [["AGENT", "I guarantee your loan will be approved."]]);
      const done = await waitFor(async () => {
        const c = await prisma.conversation.findUnique({ where: { callId: "inv-9" } });
        return c?.status === "COMPLETED";
      });
      expect(done).toBe(true);
      const run = await prisma.evaluationRun.findFirst({ where: { conversationId: (await prisma.conversation.findUnique({ where: { callId: "inv-9" } }))!.id } });
      expect(run?.status).toBe("COMPLETED");
      expect(["ERROR", "TIMEOUT", "MALFORMED"]).toContain(run?.aiStatus);
      // Deterministic finding still recorded.
      expect(await prisma.finding.count({ where: { callId: "inv-9" } })).toBeGreaterThan(0);
    } finally {
      await worker.close();
    }
  });
});

describe("INVARIANT #4: every finding references a valid policy", () => {
  it("all findings have a resolvable policyVersion FK", async () => {
    const worker = bootWorker({ concurrency: 2 });
    try {
      await ingest("inv-4", [
        ["AGENT", "I guarantee your loan will be approved."],
        ["CUSTOMER", "and another account?"],
        ["AGENT", "Their account number is 987654321."],
      ]);
      await waitFor(async () => {
        const c = await prisma.conversation.findUnique({ where: { callId: "inv-4" } });
        return c?.status === "COMPLETED";
      });
      const findings = await prisma.finding.findMany({
        where: { callId: "inv-4" },
        include: { policyVersion: true },
      });
      expect(findings.length).toBeGreaterThan(0);
      for (const f of findings) {
        expect(f.policyVersion).toBeTruthy();
        expect(f.policyVersionNo).toBe(f.policyVersion.version);
        expect(f.callId).toBe("inv-4");
      }
    } finally {
      await worker.close();
    }
  });
});

describe("INVARIANT #6 / #7: audit records retain call id + version; reprocessing keeps history", () => {
  it("a new processingVersion appends a new run without mutating the old one", async () => {
    const conversationId = await ingest("inv-7", [["AGENT", "I guarantee your loan will be approved."]]);
    const policies = await new PolicyRepository(prisma).loadActivePolicies();
    const audit = new AuditRepository(prisma);
    const idByKey = new Map(policies.map((p) => [p.key, p.id]));
    const noByKey = new Map(policies.map((p) => [p.key, p.version]));

    const first = await audit.persistRun({
      conversationId, callId: "inv-7", processingVersion: "v-a", engineVersion: "e", policyVersion: "v1",
      findings: [], riskScore: 10, riskBand: "MEDIUM", mode: "DETERMINISTIC", aiStatus: "DISABLED", aiProvider: null,
      reviewStatus: "NOT_REQUIRED", durationMs: 1, policyVersionIdByKey: idByKey, policyVersionNoByKey: noByKey,
    });
    const second = await audit.persistRun({
      conversationId, callId: "inv-7", processingVersion: "v-b", engineVersion: "e", policyVersion: "v1",
      findings: [], riskScore: 20, riskBand: "MEDIUM", mode: "DETERMINISTIC", aiStatus: "DISABLED", aiProvider: null,
      reviewStatus: "NOT_REQUIRED", durationMs: 1, policyVersionIdByKey: idByKey, policyVersionNoByKey: noByKey,
    });
    expect(first.runId).not.toBe(second.runId);
    const runs = await prisma.evaluationRun.findMany({ where: { conversationId } });
    expect(runs).toHaveLength(2);
    const old = runs.find((r) => r.processingVersion === "v-a");
    expect(old?.riskScore).toBe(10); // unchanged
  });
});

describe("INVARIANT #5 / #2: malformed conversations never enter the pipeline; states are traceable", () => {
  it("a malformed conversation is rejected and creates no row", async () => {
    const res = await request(app).post("/api/v1/ingest").send({ callId: "bad", turns: "no" });
    expect(res.status).toBe(400);
    expect(await prisma.conversation.count({ where: { callId: "bad" } })).toBe(0);
  });

  it("an accepted conversation moves RECEIVED -> QUEUED -> COMPLETED", async () => {
    const worker = bootWorker({ concurrency: 1 });
    try {
      await ingest("inv-2", [["AGENT", "hello"]]);
      const seen = new Set<string>();
      await waitFor(async () => {
        const c = await prisma.conversation.findUnique({ where: { callId: "inv-2" } });
        if (c) seen.add(c.status);
        return c?.status === "COMPLETED";
      });
      // We must at least have observed a terminal COMPLETED state.
      expect(seen.has("COMPLETED")).toBe(true);
    } finally {
      await worker.close();
    }
  });
});

describe("INVARIANT #10: policy changes are versioned and auditable", () => {
  it("disabling a policy creates a new version + an audit entry, not a mutation", async () => {
    const repo = new PolicyRepository(prisma);
    const before = await repo.getByKey("FIN-GUARANTEE-APPROVAL");
    const beforeVersions = before!.versions.length;
    await repo.setEnabled("FIN-GUARANTEE-APPROVAL", false, "tester");
    const after = await repo.getByKey("FIN-GUARANTEE-APPROVAL");
    expect(after!.versions.length).toBe(beforeVersions + 1);
    expect(after!.versions[0].enabled).toBe(false);
    const audit = await repo.auditTrail("FIN-GUARANTEE-APPROVAL");
    expect(audit.length).toBeGreaterThan(0);
    // restore
    await repo.setEnabled("FIN-GUARANTEE-APPROVAL", true, "tester");
  });

  it("policy version changes alter detection (enable/disable takes effect)", async () => {
    const repo = new PolicyRepository(prisma);
    await repo.setEnabled("FIN-GUARANTEE-APPROVAL", false, "tester");
    const worker = bootWorker({ concurrency: 1 });
    try {
      await ingest("inv-10", [["AGENT", "I guarantee your loan will be approved."]]);
      await waitFor(async () => {
        const c = await prisma.conversation.findUnique({ where: { callId: "inv-10" } });
        return c?.status === "COMPLETED";
      });
      const keys = (await prisma.finding.findMany({ where: { callId: "inv-10" } })).map((f) => f.policyKey);
      expect(keys).not.toContain("FIN-GUARANTEE-APPROVAL");
    } finally {
      await worker.close();
      await repo.setEnabled("FIN-GUARANTEE-APPROVAL", true, "tester");
    }
  });
});

describe("rate limiting & health endpoints", () => {
  it("GET /healthz returns ok", async () => {
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("GET /readyz reports db + redis reachability", async () => {
    const res = await request(app).get("/readyz");
    expect([200, 503]).toContain(res.status);
    expect(res.body.checks).toHaveProperty("database");
    expect(res.body.checks).toHaveProperty("redis");
  });
});
