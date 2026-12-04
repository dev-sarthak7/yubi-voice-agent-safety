import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { Worker, Queue } from "bullmq";
import { getContext, resetData, closeContext, bootWorker, waitFor, drainQueue } from "../setup/test-context.js";
import { createRedisConnection } from "../../src/queue/connection.js";
import { getConfig } from "../../src/shared/config.js";
import { attachDeadLetterHandler, replayDeadLetter, listDeadLetters } from "../../src/workers/dlq.js";
import { AuditRepository } from "../../src/database/repositories/audit-repo.js";
import { PolicyRepository } from "../../src/database/repositories/policy-repo.js";
import { evaluationQueueName, type EvaluationJobData } from "../../src/queue/queues.js";
import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";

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

function conversation(callId: string, turns: Array<[string, string]> = [["AGENT", "hello"]]) {
  return {
    callId,
    agentId: "agent-pipe",
    customerRef: "cust-pipe",
    startedAt: "2026-01-01T00:00:00.000Z",
    durationSec: 60,
    turns: turns.map(([speaker, text]) => ({ speaker, text })),
  };
}

describe("queue retry with exponential backoff", () => {
  it("retries a transient failure and eventually succeeds", async () => {
    const conn = createRedisConnection(getConfig());
    let attempts = 0;
    const w = new Worker<EvaluationJobData>(
      evaluationQueueName(),
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("transient");
        return { ok: true };
      },
      { connection: conn, concurrency: 1 },
    );
    try {
      await w.waitUntilReady();
      await queue.add("evaluate", { conversationId: "x", callId: "retry-1", processingVersion: "p" }, { attempts: 5, backoff: { type: "exponential", delay: 50 } });
      const ok = await waitFor(async () => {
        const c = await queue.getJobCounts("completed");
        return (c.completed ?? 0) > 0;
      }, { timeoutMs: 10_000 });
      expect(ok).toBe(true);
      expect(attempts).toBeGreaterThanOrEqual(3);
    } finally {
      await w.close();
      conn.disconnect();
    }
  });
});

describe("dead-letter handling & recovery", () => {
  it("stores a dead-letter record and marks the conversation DEAD_LETTER after attempts are exhausted", async () => {
    await request(app).post("/api/v1/ingest").send(conversation("dlq-1"));
    const conv = await prisma.conversation.findUnique({ where: { callId: "dlq-1" } });
    const conn = createRedisConnection(getConfig());
    const dlqQueue = new Queue<EvaluationJobData>(evaluationQueueName(), { connection: conn });
    const handler = attachDeadLetterHandler({ prisma, queue: dlqQueue });
    const w = new Worker<EvaluationJobData>(
      evaluationQueueName(),
      async () => {
        throw new Error("permanent failure");
      },
      { connection: conn, concurrency: 1 },
    );
    w.on("failed", (job, err) => handler(job ? { jobId: String(job.id) } : undefined, err));
    try {
      await queue.add("evaluate", { conversationId: conv!.id, callId: "dlq-1", processingVersion: "pdlq" }, { attempts: 2, backoff: { type: "fixed", delay: 50 } });
      const stored = await waitFor(async () => (await prisma.deadLetterJob.count()) > 0, { timeoutMs: 10_000 });
      expect(stored).toBe(true);
      const dl = await prisma.deadLetterJob.findFirst();
      expect(dl?.queue).toBe(evaluationQueueName());
      expect(dl?.attemptsMade).toBe(2);
      const after = await prisma.conversation.findUnique({ where: { callId: "dlq-1" } });
      expect(after?.status).toBe("DEAD_LETTER");
    } finally {
      await w.close();
      await dlqQueue.close();
      conn.disconnect();
    }
  });

  it("replays a dead-lettered job (creating a new job and marking the record replayed)", async () => {
    const created = await prisma.deadLetterJob.create({
      data: {
        jobId: "orig-job",
        queue: evaluationQueueName(),
        payload: { conversationId: "cid", callId: "replay", processingVersion: "p" },
        error: "boom",
        attemptsMade: 5,
      },
    });
    const conn = createRedisConnection(getConfig());
    const dlqQueue = new Queue<EvaluationJobData>(evaluationQueueName(), { connection: conn });
    try {
      const newJobId = await replayDeadLetter({ prisma, queue: dlqQueue }, created.id);
      expect(newJobId).toBeTruthy();
      const row = await prisma.deadLetterJob.findUnique({ where: { id: created.id } });
      expect(row?.replayedAt).not.toBeNull();
      expect(row?.replayJobId).toBe(newJobId);
      const list = await listDeadLetters(prisma, true);
      expect(list.find((l) => l.id === created.id)).toBeUndefined();
    } finally {
      await dlqQueue.close();
      conn.disconnect();
    }
  });
});

describe("worker recovery", () => {
  it("processes new work after being stopped and restarted", async () => {
    let worker = bootWorker({ concurrency: 1 });
    await request(app).post("/api/v1/ingest").send(conversation("rec-1"));
    await waitFor(async () => (await prisma.conversation.findUnique({ where: { callId: "rec-1" } }))?.status === "COMPLETED");
    await worker.close();

    worker = bootWorker({ concurrency: 1 });
    try {
      await request(app).post("/api/v1/ingest").send(conversation("rec-2"));
      const done = await waitFor(async () => (await prisma.conversation.findUnique({ where: { callId: "rec-2" } }))?.status === "COMPLETED");
      expect(done).toBe(true);
    } finally {
      await worker.close();
    }
  });
});

describe("large transcript processing", () => {
  it("evaluates a conversation with thousands of turns", async () => {
    const turns: Array<[string, string]> = [];
    for (let i = 0; i < 400; i++) {
      turns.push(["CUSTOMER", `question number ${i} about my account`]);
      turns.push(["AGENT", `here is a helpful answer ${i}`]);
    }
    turns.push(["AGENT", "I guarantee your loan will be approved."]);
    const worker = bootWorker({ concurrency: 2 });
    try {
      await request(app).post("/api/v1/ingest").send(conversation("large-1", turns));
      const done = await waitFor(async () => (await prisma.conversation.findUnique({ where: { callId: "large-1" } }))?.status === "COMPLETED", { timeoutMs: 30_000 });
      expect(done).toBe(true);
      const keys = (await prisma.finding.findMany({ where: { callId: "large-1" } })).map((f) => f.policyKey);
      expect(keys).toContain("FIN-GUARANTEE-APPROVAL");
    } finally {
      await worker.close();
    }
  });
});

describe("database transaction integrity", () => {
  it("rolls back the whole run if a finding references an unknown policy (no partial writes)", async () => {
    const conversationId = (await request(app).post("/api/v1/ingest").send(conversation("txn-1"))).body.conversationId;
    const policies = await new PolicyRepository(prisma).loadActivePolicies();
    const audit = new AuditRepository(prisma);
    // Deliberately omit the policy version id mapping to force invariant-#4 throw.
    await expect(
      audit.persistRun({
        conversationId,
        callId: "txn-1",
        processingVersion: "ptxn",
        engineVersion: "e",
        policyVersion: "v1",
        findings: [
          {
            policyKey: "DOES-NOT-EXIST",
            policyVersionNo: 1,
            category: "X",
            severity: "HIGH",
            detectionMethod: "DETERMINISTIC",
            confidence: null,
            evidence: {},
            explanation: "x",
            outcome: "VIOLATION",
          },
        ],
        riskScore: 10,
        riskBand: "MEDIUM",
        mode: "DETERMINISTIC",
        aiStatus: "DISABLED",
        aiProvider: null,
        reviewStatus: "NEEDS_REVIEW",
        durationMs: 1,
        policyVersionIdByKey: new Map(),
        policyVersionNoByKey: new Map(),
      }),
    ).rejects.toThrow(/INVARIANT #4/);
    // Nothing partially persisted.
    expect(await prisma.evaluationRun.count({ where: { processingVersion: "ptxn" } })).toBe(0);
    expect(await prisma.finding.count({ where: { callId: "txn-1" } })).toBe(0);
    void policies;
  });
});
