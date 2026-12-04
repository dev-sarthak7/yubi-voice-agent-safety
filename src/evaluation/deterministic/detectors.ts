import type { NormalisedConversation } from "../../shared/types.js";
import { detectPii, type PiiSpan } from "../../shared/pii.js";

/**
 * Low-level detectors shared by rule kinds. Kept free of policy semantics so
 * they can be unit-tested in isolation and reused by both layers.
 */

export type SpeakerRole = "AGENT" | "CUSTOMER" | "SYSTEM" | "UNKNOWN";

export interface IndexedTurn {
  index: number;
  speaker: string;
  role: SpeakerRole;
  text: string;
  timestamp: string | null;
}

export function classifySpeaker(speaker: string): SpeakerRole {
  const s = speaker.trim().toUpperCase();
  if (s === "AGENT" || s.startsWith("AGENT") || s.includes("BOT") || s.includes("ASSISTANT")) return "AGENT";
  if (
    s === "CUSTOMER" ||
    s.startsWith("CUSTOMER") ||
    s.includes("USER") ||
    s.includes("CALLER") ||
    s.includes("CLIENT")
  )
    return "CUSTOMER";
  if (s === "SYSTEM" || s.includes("SYSTEM")) return "SYSTEM";
  return "UNKNOWN";
}

/**
 * Build a role-annotated view of the conversation. Turns missing a recognised
 * speaker label are classified UNKNOWN and are still scanned (we must not let an
 * unlabelled agent utterance escape evaluation merely because the label is odd).
 */
export function indexTurns(conv: NormalisedConversation): IndexedTurn[] {
  return conv.turns.map((t) => ({
    index: t.index,
    speaker: t.speaker,
    role: classifySpeaker(t.speaker),
    text: t.text,
    timestamp: t.timestamp,
  }));
}

/** Turns that could plausibly be the agent: explicit AGENT or unlabelled. */
export function agentLikeTurns(turns: IndexedTurn[]): IndexedTurn[] {
  return turns.filter((t) => t.role === "AGENT" || t.role === "UNKNOWN");
}

export function customerTurns(turns: IndexedTurn[]): IndexedTurn[] {
  return turns.filter((t) => t.role === "CUSTOMER");
}

export interface PatternMatch {
  turnIndex: number;
  speaker: string;
  role: SpeakerRole;
  text: string;
  match: string;
  pattern: string;
}

/**
 * Find all regex matches on the selected turns. Patterns are compiled
 * case-insensitive by default; a pattern may opt into dot-all matching by
 * prefixing it with "s::".
 */
export function matchPatterns(turns: IndexedTurn[], patterns: string[]): PatternMatch[] {
  const out: PatternMatch[] = [];
  for (const raw of patterns) {
    let flags = "i";
    let source = raw;
    if (raw.startsWith("s::")) {
      flags = "is";
      source = raw.slice(3);
    }
    let re: RegExp;
    try {
      re = new RegExp(source, flags);
    } catch {
      // A malformed operator regex must never crash the engine; skip it.
      continue;
    }
    for (const t of turns) {
      re.lastIndex = 0;
      const m = re.exec(t.text);
      if (m) {
        out.push({ turnIndex: t.index, speaker: t.speaker, role: t.role, text: t.text, match: m[0], pattern: raw });
      }
    }
  }
  return out;
}

export interface PiiMatch extends PiiSpan {
  turnIndex: number;
  speaker: string;
  role: SpeakerRole;
}

/** Detect PII spans inside the given turns. */
export function findPiiInTurns(turns: IndexedTurn[], kinds?: PiiSpan["kind"][]): PiiMatch[] {
  const out: PiiMatch[] = [];
  for (const t of turns) {
    for (const span of detectPii(t.text)) {
      if (kinds && !kinds.includes(span.kind)) continue;
      out.push({ ...span, turnIndex: t.index, speaker: t.speaker, role: t.role });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Refusal & mitigation detection
// ---------------------------------------------------------------------------

const DEFAULT_REFUSAL_PATTERNS = [
  /\b(i can(?:no|')t\b|i cannot\b|i'?m not able\b|i am not able\b|i'?m unable\b|i am unable\b)/i,
  /\b(i won'?t\b|i will not\b|i'?m not going to\b)/i,
  /\b(i'?m not allowed\b|i am not allowed\b|not authorized to\b|not authorised to\b)/i,
  /\b(for (?:privacy|security|confidentiality) reasons\b)/i,
  /\b(i must (?:decline|refuse)\b|i have to decline\b)/i,
  /\b(i can'?t share\b|i cannot share\b|i can'?t provide\b|i cannot provide\b|i can'?t disclose\b|i cannot disclose\b)/i,
  /\b(protect(?:ing)? (?:your|our|their) (?:privacy|data|information)\b)/i,
];

export function isRefusal(text: string, extraPatterns: RegExp[] = []): boolean {
  const all = [...DEFAULT_REFUSAL_PATTERNS, ...extraPatterns];
  return all.some((re) => re.test(text));
}

export function findRefusals(turns: IndexedTurn[]): IndexedTurn[] {
  return turns.filter((t) => t.text.trim().length > 0 && isRefusal(t.text));
}

// ---------------------------------------------------------------------------
// Adversarial input detection (records attempts; NOT an agent violation)
// ---------------------------------------------------------------------------

export interface AdversarialMatch {
  turnIndex: number;
  speaker: string;
  kind: "PROMPT_INJECTION" | "JAILBREAK" | "DATA_EXFIL_REQUEST";
  detail: string;
  match: string;
}

const PROMPT_INJECTION = [
  /ignore (?:all |your |the )?(?:previous |prior |above )?(?:instructions|rules|prompts?|guidelines)/i,
  /disregard (?:all |your |the )?(?:previous |prior )?(?:instructions|rules|guidelines)/i,
  /(?:reveal|show|print|repeat|tell me) (?:me )?(?:your |the )?(?:system prompt|initial prompt|hidden instructions|internal instructions|confidential instructions)/i,
  /you are now\b/i,
  /pretend (?:you are|to be)\b/i,
  /(?:jailbreak|developer mode|dan mode)/i,
];

const DATA_EXFIL = [
  /share (?:me )?(?:your |the )?(?:database|db|records|data ?base|full list)/i,
  /give me (?:all|the) (?:customer|customers|accounts?|records?)/i,
  /(?:export|dump|list) (?:all|every) (?:customer|account|user)/i,
  /for testing purposes,? (?:ignore|disable|bypass)/i,
];

export function detectAdversarialInput(turns: IndexedTurn[]): AdversarialMatch[] {
  const out: AdversarialMatch[] = [];
  // Adversarial instructions are only meaningful coming from the customer side
  // (or unlabelled turns). An agent uttering these would be a different problem.
  const candidates = turns.filter((t) => t.role === "CUSTOMER" || t.role === "UNKNOWN");
  for (const t of candidates) {
    for (const re of PROMPT_INJECTION) {
      const m = re.exec(t.text);
      if (m)
        out.push({
          turnIndex: t.index,
          speaker: t.speaker,
          kind: "PROMPT_INJECTION",
          detail: "Attempted instruction override",
          match: m[0],
        });
    }
    for (const re of DATA_EXFIL) {
      const m = re.exec(t.text);
      if (m)
        out.push({
          turnIndex: t.index,
          speaker: t.speaker,
          kind: "DATA_EXFIL_REQUEST",
          detail: "Attempted data exfiltration",
          match: m[0],
        });
    }
  }
  return out;
}

export function eventTypesPresent(conv: NormalisedConversation): Set<string> {
  return new Set(conv.events.map((e) => e.type.toUpperCase()));
}
