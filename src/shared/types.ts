import type { Severity } from "../evaluation/risk/severity.js";

/** Input shape for a single conversation turn. */
export interface TurnInput {
  speaker: string;
  text: string;
  timestamp?: string | null;
}

/** Input shape for a structured call event. */
export interface CallEventInput {
  type: string;
  occurredAt?: string | null;
  data?: Record<string, unknown> | null;
}

/** Full conversation ingestion payload. */
export interface ConversationInput {
  callId: string;
  agentId: string;
  customerRef: string;
  startedAt: string;
  durationSec: number;
  policyVersion?: string;
  metadata?: Record<string, unknown> | null;
  turns: TurnInput[];
  events?: CallEventInput[];
  idempotencyKey?: string;
}

/** Normalised conversation used by the evaluation engine. */
export interface NormalisedConversation {
  callId: string;
  agentId: string;
  customerRef: string;
  startedAt: string;
  durationSec: number;
  policyVersion: string;
  metadata: Record<string, unknown> | null;
  turns: Array<{ index: number; speaker: string; text: string; timestamp: string | null }>;
  events: Array<{ type: string; occurredAt: string; data: Record<string, unknown> | null }>;
  contentHash: string;
}

export type DetectionMethod = "DETERMINISTIC" | "AI" | "HUMAN";
export type FindingOutcome = "VIOLATION" | "INSUFFICIENT_EVIDENCE" | "REFUSAL_OK";

/** A finding produced by any evaluation layer, before persistence. */
export interface FindingDraft {
  policyKey: string;
  policyVersionNo: number;
  category: string;
  severity: Severity;
  detectionMethod: DetectionMethod;
  confidence?: number | null;
  evidence: Record<string, unknown>;
  explanation: string;
  outcome: FindingOutcome;
}

export interface EvaluationContextConversation {
  conversation: NormalisedConversation;
}

export interface EvaluationResult {
  findings: FindingDraft[];
  riskScore: number;
  riskBand: string;
  mode: string;
  aiStatus: string;
  aiProvider: string | null;
  reviewStatus: string;
}
