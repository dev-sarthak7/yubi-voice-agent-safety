import { performance } from "node:perf_hooks";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "bullmq";
import { createPrismaClient, disconnectPrisma } from "../src/database/client.js";
import { getConfig } from "../src/shared/config.js";
import { createRedisConnection } from "../src/queue/connection.js";
import { createEvaluationQueue, evaluationQueueName } from "../src/queue/queues.js";
import { processEvaluationJob } from "../src/workers/processor.js";
import { buildProvider } from "../src/evaluation/contextual/factory.js";
import { seedPolicies } from "../scripts/seed.js";
import { generateDataset } from "./dataset.js";

/**
 * Reproducible benchmark harness.
 *
 * It ingests a synthetic dataset, enqueues evaluation jobs, runs REAL workers,
 * and measures end-to-end per-call latency (enqueue -> evaluated) plus
 * throughput at a given worker concurrency. Every number is produced by ACTUAL
 * execution - nothing is hardcoded or pre-filled.
 *
 * Usage:
 *   node benchmarks/run-benchmark.js --count 2000 --concurrency 8 [--ai] [--label run-a]
 */

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function flag(name) {
  return process.argv.includes("--" + name);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}
function round2(n) {
  return Math.round(n * 100) / 100;
}

async function main() {
  const count = Number(arg("count", "2000"));
  const concurrency = Number(arg("concurrency", "8"));
  const seed = Number(arg("seed", "12345"));
  const label = arg("label", "c" + concurrency);
  const useAi = flag("ai");
  const cfg = getConfig();

  const prisma = createPrismaClient();
  await seedPolicies(prisma);

  // Clean any prior benchmark data so runs are independent and reproducible.
  await prisma.$executeRawUnsafe("DELETE FROM incidents WHERE \"callId\" LIKE 'bench-%'");
  await prisma.$executeRawUnsafe("DELETE FROM findings WHERE \"callId\" LIKE 'bench-%'");
  await prisma.$executeRawUnsafe("DELETE FROM evaluation_runs WHERE \"policyVersion\" = 'bench'");
  await prisma.$executeRawUnsafe("DELETE FROM conversations WHERE \"callId\" LIKE 'bench-%'");

  const dataset = generateDataset({ count, seed, violationRate: 0.35, avgTurns: 10 });

  const connection = createRedisConnection(cfg);
  const queue = createEvaluationQueue(connection, cfg);
  await queue.obliterate({ force: true }).catch(() => {});

  // ---- Ingestion phase ----
  const ingestStart = performance.now();
  const idByCallId = new Map();
  const CHUNK = 500;
  for (let i = 0; i < dataset.length; i += CHUNK) {
    const chunk = dataset.slice(i, i + CHUNK);
    const created = await prisma.$transaction(
      chunk.map((c) =>
        prisma.conversation.create({
          data: {
            callId: c.callId,
            agentId: c.agentId,
            customerRef: c.customerRef,
            startedAt: new Date(c.startedAt),
            durationSec: c.durationSec,
            policyVersion: "bench",
            contentHash: "bench-" + c.callId,
            turnCount: c.turns.length,
            status: "QUEUED",
            turns: { create: c.turns.map((t, idx) => ({ index: idx, speaker: t.speaker, text: t.text })) },
            events: { create: (c.events ?? []).map((e) => ({ type: e.type, occurredAt: new Date(c.startedAt) })) },
          },
        }),
      ),
    );
    for (const conv of created) idByCallId.set(conv.callId, conv.id);
  }
  const ingestMs = performance.now() - ingestStart;

  // ---- Enqueue phase ----
  const jobs = [];
  for (const c of dataset) {
    const t0 = performance.now();
    await queue.add(
      "evaluate",
      { conversationId: idByCallId.get(c.callId), callId: c.callId, processingVersion: "bench" },
      { jobId: "bench:" + c.callId + ":bench" },
    );
    jobs.push({ id: c.callId, t0 });
  }

  // ---- Processing phase ----
  const builtAi = useAi ? buildProvider({ ...cfg, AI_ENABLED: true }) : null;
  const contextual = builtAi
    ? {
        enabled: builtAi.enabled,
        provider: builtAi.provider,
        model: builtAi.model,
        timeoutMs: cfg.AI_TIMEOUT_MS,
        maxRetries: cfg.AI_MAX_RETRIES,
      }
    : undefined;

  const completedAt = new Map();
  const expected = dataset.length;
  const worker = new Worker(
    evaluationQueueName(),
    async (job) => {
      const res = await processEvaluationJob(job, { prisma, cfg, contextual });
      completedAt.set(job.data.callId, performance.now());
      return res;
    },
    { connection, concurrency },
  );

  const runStart = performance.now();
  const deadline = Date.now() + 10 * 60 * 1000;
  while (completedAt.size < expected && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
  }
  const runMs = performance.now() - runStart;
  await worker.close();

  const counts = await queue.getJobCounts("completed", "failed", "waiting", "active");

  const latencies = [];
  for (const j of jobs) {
    const done = completedAt.get(j.id);
    if (done !== undefined) latencies.push(done - j.t0);
  }
  latencies.sort((a, b) => a - b);
  const successful = latencies.length;
  const failed = expected - successful;

  const violations = await prisma.finding.count({ where: { callId: { startsWith: "bench-" } } });

  const redisInfo = await connection.info("server").catch(() => "");
  const redisVerMatch = redisInfo.match(/redis_version:([^\r\n]+)/);
  const redisLabel = redisVerMatch ? `redis ${redisVerMatch[1]}` : "redis (unknown)";
  const isPglite = cfg.DATABASE_URL.includes("55432") || cfg.DATABASE_URL.includes("pglite");

  const result = {
    label,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform + " " + process.arch,
      database: isPglite ? "postgres via PGlite-over-TCP harness" : "postgresql",
      redis: redisLabel,
      mode: contextual?.enabled ? "DETERMINISTIC+AI" : "DETERMINISTIC",
    },
    config: { workerConcurrency: concurrency, datasetSize: count, avgTurns: 10 },
    ingestion: {
      totalCalls: count,
      ingestWallMs: Math.round(ingestMs),
      ingestCallsPerSec: Math.round((count / ingestMs) * 1000),
    },
    processing: {
      callsEvaluated: successful,
      callsFailed: failed,
      queueCompleted: counts.completed,
      queueFailed: counts.failed,
      wallMs: Math.round(runMs),
      throughputCallsPerSec: round2((successful / runMs) * 1000),
      avgLatencyMs: successful ? round2(latencies.reduce((a, b) => a + b, 0) / successful) : null,
      p50LatencyMs: round2(percentile(latencies, 50)),
      p95LatencyMs: round2(percentile(latencies, 95)),
      p99LatencyMs: round2(percentile(latencies, 99)),
      maxLatencyMs: latencies.length ? round2(latencies[latencies.length - 1]) : null,
    },
    findings: { totalViolations: violations },
    memoryMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
  };

  const outDir = join(process.cwd(), "benchmarks", "results");
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, label + ".json");
  writeFileSync(file, JSON.stringify(result, null, 2));
  process.stdout.write(JSON.stringify(result, null, 2) + "\n\nwrote " + file + "\n");

  await queue.close();
  connection.disconnect();
  await prisma.$disconnect();
  await disconnectPrisma();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
