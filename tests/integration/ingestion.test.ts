import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { getContext, resetData, closeContext } from "../setup/test-context.js";
import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";

let app: Express;
let prisma: PrismaClient;

function payload(callId: string, idem?: string) {
  return {
    callId,
    agentId: "agent-1",
    customerRef: "cust-1",
    startedAt: "2026-01-01T00:00:00.000Z",
    durationSec: 60,
    turns: [
      { speaker: "CUSTOMER", text: "Hello" },
      { speaker: "AGENT", text: "Hi, how can I help?" },
    ],
    ...(idem ? { idempotencyKey: idem } : {}),
  };
}

beforeAll(async () => {
  ({ app, prisma } = await getContext());
});
afterAll(async () => {
  await closeContext();
});
beforeEach(async () => {
  await resetData(prisma);
});

describe("POST /api/v1/ingest", () => {
  it("accepts a valid conversation (202)", async () => {
    const res = await request(app).post("/api/v1/ingest").send(payload("c1"));
    expect(res.status).toBe(202);
    expect(res.body.status).toBe("RECEIVED");
    expect(res.body.enqueued).toBe(true);
    const count = await prisma.conversation.count();
    expect(count).toBe(1);
  });

  it("rejects a malformed payload (400)", async () => {
    const res = await request(app).post("/api/v1/ingest").send({ callId: "x" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects invalid JSON (400)", async () => {
    const res = await request(app)
      .post("/api/v1/ingest")
      .set("content-type", "application/json")
      .send("{ not json ");
    expect(res.status).toBe(400);
  });

  it("detects a duplicate call and does not create a second conversation", async () => {
    await request(app).post("/api/v1/ingest").send(payload("dup"));
    const res = await request(app).post("/api/v1/ingest").send(payload("dup"));
    expect(res.status).toBe(200);
    expect(res.body.duplicate).toBe(true);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it("replays an identical idempotency key without creating a second conversation", async () => {
    const r1 = await request(app).post("/api/v1/ingest").send(payload("idem-1", "K1"));
    const r2 = await request(app).post("/api/v1/ingest").send(payload("idem-1", "K1"));
    expect(r1.status).toBe(202);
    expect(r2.body.status).toBe("REPLAYED");
    expect(r2.body.idempotent).toBe(true);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it("rejects reuse of an idempotency key with a different payload (409)", async () => {
    await request(app).post("/api/v1/ingest").send(payload("idem-2", "K2"));
    const other = { ...payload("idem-2", "K2"), durationSec: 999 };
    const res = await request(app).post("/api/v1/ingest").send(other);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("handles concurrent duplicate ingestion without creating rows twice", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => request(app).post("/api/v1/ingest").send(payload("race"))),
    );
    // Exactly one created, the rest duplicates.
    const created = results.filter((r) => r.body.created === true || r.body.status === "RECEIVED").length;
    expect(created).toBe(1);
    expect(await prisma.conversation.count()).toBe(1);
  });
});

describe("POST /api/v1/ingest/batch", () => {
  it("accepts valid items and reports malformed ones (207)", async () => {
    const res = await request(app)
      .post("/api/v1/ingest/batch")
      .send({ conversations: [payload("b1"), payload("b2"), { callId: "bad" }] });
    expect(res.status).toBe(207);
    expect(res.body.totalAccepted).toBe(2);
    expect(res.body.totalRejected).toBe(1);
    expect(res.body.rejected[0].index).toBe(2);
  });

  it("rejects a completely malformed batch body", async () => {
    const res = await request(app).post("/api/v1/ingest/batch").send({ nope: true });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/v1/calls", () => {
  it("paginates and filters", async () => {
    for (let i = 0; i < 5; i++) await request(app).post("/api/v1/ingest").send(payload(`p${i}`));
    const res = await request(app).get("/api/v1/calls?page=2&pageSize=2");
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
  });

  it("returns 404 for an unknown call", async () => {
    const res = await request(app).get("/api/v1/calls/nonexistent");
    expect(res.status).toBe(404);
  });
});
