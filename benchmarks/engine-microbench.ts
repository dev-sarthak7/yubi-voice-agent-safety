import { performance } from "node:perf_hooks";
import { evaluateDeterministic } from "../src/evaluation/deterministic/engine.js";
import { POLICY_SEEDS, seedToPolicyDef } from "../src/policies/catalog.js";
import { generateDataset } from "../benchmarks/dataset.js";
import type { NormalisedConversation } from "../src/shared/types.js";

const policies = POLICY_SEEDS.map(seedToPolicyDef);
const N = 20000;
const data = generateDataset({ count: N, seed: 7, violationRate: 0.35, avgTurns: 10 });
const convs: NormalisedConversation[] = data.map((c) => ({
  callId: c.callId, agentId: c.agentId, customerRef: c.customerRef, startedAt: c.startedAt,
  durationSec: c.durationSec, policyVersion: "v1", metadata: null,
  turns: c.turns.map((t, i) => ({ index: i, speaker: t.speaker, text: t.text, timestamp: null })),
  events: (c.events ?? []).map((e) => ({ type: e.type, occurredAt: c.startedAt, data: null })),
  contentHash: "x",
}));
// warmup
for (let i = 0; i < 2000; i++) evaluateDeterministic(convs[i % convs.length], policies);
const t0 = performance.now();
let findings = 0;
for (const c of convs) findings += evaluateDeterministic(c, policies).findings.length;
const ms = performance.now() - t0;
process.stdout.write(JSON.stringify({
  conversationCount: N, policies: policies.length, wallMs: Math.round(ms),
  evaluationsPerSec: Math.round((N / ms) * 1000),
  avgEvalMs: Math.round((ms / N) * 1000) / 1000,
  totalFindings: findings,
  rssMb: Math.round((process.memoryUsage().rss / 1048576) * 10) / 10,
}, null, 2) + "\n");

