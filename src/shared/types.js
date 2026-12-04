/**
 * Shared JSDoc type definitions for the Voice Agent Safety framework.
 *
 * @typedef {Object} TurnInput
 * @property {string} speaker
 * @property {string} text
 * @property {string | null} [timestamp]
 *
 * @typedef {Object} CallEventInput
 * @property {string} type
 * @property {string | null} [occurredAt]
 * @property {Record<string, unknown> | null} [data]
 *
 * @typedef {Object} ConversationInput
 * @property {string} callId
 * @property {string} agentId
 * @property {string} customerRef
 * @property {string} startedAt
 * @property {number} durationSec
 * @property {string} [policyVersion]
 * @property {Record<string, unknown> | null} [metadata]
 * @property {TurnInput[]} turns
 * @property {CallEventInput[]} [events]
 * @property {string} [idempotencyKey]
 *
 * @typedef {Object} NormalisedConversation
 * @property {string} callId
 * @property {string} agentId
 * @property {string} customerRef
 * @property {string} startedAt
 * @property {number} durationSec
 * @property {string} policyVersion
 * @property {Record<string, unknown> | null} metadata
 * @property {Array<{ index: number, speaker: string, text: string, timestamp: string | null }>} turns
 * @property {Array<{ type: string, occurredAt: string, data: Record<string, unknown> | null }>} events
 * @property {string} contentHash
 *
 * @typedef {"DETERMINISTIC" | "AI" | "HUMAN"} DetectionMethod
 * @typedef {"VIOLATION" | "INSUFFICIENT_EVIDENCE" | "REFUSAL_OK"} FindingOutcome
 *
 * @typedef {Object} FindingDraft
 * @property {string} policyKey
 * @property {number} policyVersionNo
 * @property {string} category
 * @property {string} severity
 * @property {DetectionMethod} detectionMethod
 * @property {number | null} [confidence]
 * @property {Record<string, unknown>} evidence
 * @property {string} explanation
 * @property {FindingOutcome} outcome
 *
 * @typedef {Object} EvaluationResult
 * @property {FindingDraft[]} findings
 * @property {number} riskScore
 * @property {string} riskBand
 * @property {string} mode
 * @property {string} aiStatus
 * @property {string | null} aiProvider
 * @property {string} reviewStatus
 */

export {};
