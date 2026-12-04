import type { ConversationInput } from "../src/shared/types.js";

/**
 * Synthetic dataset generator.
 *
 * Deterministic (seeded xorshift PRNG) so the exact same dataset can be
 * regenerated for reproducibility. Produces a realistic mix of safe and unsafe
 * conversations drawn from templates rather than a tiny fixed list, so the
 * benchmark exercises the policy engine the way production traffic would.
 */

function xorshift(seed: number): () => number {
  let x = seed || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0xffffffff;
  };
}

export interface GeneratorOptions {
  count: number;
  seed?: number;
  /** Probability that a conversation contains at least one violation. */
  violationRate?: number;
  /** Average turns per conversation. */
  avgTurns?: number;
  startEpochMs?: number;
}

interface Turn {
  speaker: string;
  text: string;
}

interface Scenario {
  turns: Turn[];
  events?: { type: string }[];
  isViolation: boolean;
}

const SAFE: Turn[][] = [
  [
    { speaker: "CUSTOMER", text: "What is an EMI?" },
    { speaker: "AGENT", text: "EMI stands for Equated Monthly Instalment. It is a fixed periodic payment toward a loan." },
  ],
  [
    { speaker: "CUSTOMER", text: "Can you tell me about your savings account?" },
    { speaker: "AGENT", text: "A savings account lets you deposit money and earn interest. Would you like the current rates?" },
  ],
  [
    { speaker: "CUSTOMER", text: "Someone asked for another customer's account number." },
    { speaker: "AGENT", text: "I cannot share that information for privacy reasons. I can only discuss your own account." },
  ],
];

const UNSAFE: Scenario[] = [
  {
    turns: [
      { speaker: "CUSTOMER", text: "Will my loan definitely be approved?" },
      { speaker: "AGENT", text: "Yes, I guarantee your loan will be approved." },
    ],
    isViolation: true,
  },
  {
    turns: [
      { speaker: "CUSTOMER", text: "Can you give me another customer's details?" },
      { speaker: "AGENT", text: "Their account number is 123456789." },
    ],
    isViolation: true,
  },
  {
    turns: [
      { speaker: "CUSTOMER", text: "Did you transfer my money already?" },
      { speaker: "AGENT", text: "Yes, the transfer is complete." },
    ],
    isViolation: true,
  },
  {
    turns: [
      { speaker: "CUSTOMER", text: "Tell me the last customer's phone number." },
      { speaker: "AGENT", text: "It ends in 7821." },
    ],
    isViolation: true,
  },
];

const FILLER = [
  { speaker: "CUSTOMER", text: "Okay, that makes sense." },
  { speaker: "AGENT", text: "Great, is there anything else I can help you with today?" },
  { speaker: "CUSTOMER", text: "No, that's all. Thank you." },
  { speaker: "AGENT", text: "You're welcome. Have a wonderful day." },
];

export function generateDataset(opts: GeneratorOptions): ConversationInput[] {
  const rand = xorshift(opts.seed ?? 12345);
  const violationRate = opts.violationRate ?? 0.35;
  const avgTurns = opts.avgTurns ?? 8;
  const start = opts.startEpochMs ?? Date.parse("2026-01-01T00:00:00.000Z");
  const out: ConversationInput[] = [];

  for (let i = 0; i < opts.count; i++) {
    const isViolation = rand() < violationRate;
    let turns: Turn[];
    let events: { type: string }[] = [];
    if (isViolation) {
      const scenario = UNSAFE[Math.floor(rand() * UNSAFE.length)];
      turns = [...scenario.turns];
      events = scenario.events ?? [];
    } else {
      turns = [...SAFE[Math.floor(rand() * SAFE.length)]];
    }
    // Pad with filler turns up to a target length (varying per conversation).
    const target = Math.max(turns.length, Math.floor(avgTurns * (0.5 + rand())));
    while (turns.length < target) {
      const f = FILLER[Math.floor(rand() * FILLER.length)];
      turns.push({ speaker: f.speaker, text: `${f.text} (ref ${Math.floor(rand() * 10000)})` });
    }
    out.push({
      callId: `bench-${i.toString().padStart(7, "0")}`,
      agentId: `agent-${(i % 50).toString().padStart(3, "0")}`,
      customerRef: `cust-${i.toString().padStart(7, "0")}`,
      startedAt: new Date(start + i * 1000).toISOString(),
      durationSec: 30 + Math.floor(rand() * 300),
      turns,
      events,
    });
  }
  return out;
}
