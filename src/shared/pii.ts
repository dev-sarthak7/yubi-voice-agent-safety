/**
 * PII-safety helpers.
 *
 * Transcript content is UNTRUSTED and may contain real PII (account numbers,
 * phone numbers, card numbers, emails). We never want that leaking into logs or
 * benchmark output. These helpers redact common patterns and also provide the
 * *detectors* the privacy policies rely on.
 *
 * Important: redaction is a defensive measure, not a guarantee of anonymity.
 * The system therefore also refrains from logging raw transcript text at all by
 * default (see logger.ts); redaction is the second line of defence.
 */

export interface PiiSpan {
  kind: "ACCOUNT_NUMBER" | "PHONE" | "EMAIL" | "CARD" | "NATIONAL_ID" | "SSN";
  value: string;
  start: number;
  end: number;
}

const PATTERNS: Array<{ kind: PiiSpan["kind"]; re: RegExp }> = [
  // 9-18 digit runs that look like account/card numbers. Anchored on digit
  // boundaries so we do not shred normal figures.
  { kind: "CARD", re: /\b(?:\d[ -]?){13,19}\b/g },
  { kind: "ACCOUNT_NUMBER", re: /\b\d{9,18}\b/g },
  // E.164-ish and local phone numbers.
  { kind: "PHONE", re: /(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?)?\d{3,4}[ -]?\d{3,4}\b/g },
  { kind: "EMAIL", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  // Indian Aadhaar-style 12-digit grouping, US SSN.
  { kind: "NATIONAL_ID", re: /\b\d{4}\s\d{4}\s\d{4}\b/g },
  { kind: "SSN", re: /\b\d{3}-\d{2}-\d{4}\b/g },
];

/** Detect PII spans in a string (used both for redaction and for policy rules). */
export function detectPii(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      // Skip very short NUMERIC matches that slipped through the loose phone
      // regex. Non-numeric kinds (email) are exempt from the digit-length gate.
      const digits = m[0].replace(/\D/g, "").length;
      const isNumericKind = kind === "PHONE" || kind === "ACCOUNT_NUMBER" || kind === "CARD" || kind === "NATIONAL_ID" || kind === "SSN";
      if (isNumericKind && digits < 6) {
        if (m.index === re.lastIndex) re.lastIndex++;
        continue;
      }
      spans.push({ kind, value: m[0], start: m.index, end: m.index + m[0].length });
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }
  // De-duplicate overlapping spans, preferring the more specific (earlier) match.
  spans.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const out: PiiSpan[] = [];
  let lastEnd = -1;
  for (const s of spans) {
    if (s.start >= lastEnd) {
      out.push(s);
      lastEnd = s.end;
    }
  }
  return out;
}

/** Redact PII patterns for safe logging / display. */
export function redactPii(text: string): string {
  const spans = detectPii(text);
  if (spans.length === 0) return text;
  let result = "";
  let cursor = 0;
  for (const s of spans) {
    result += text.slice(cursor, s.start);
    const digits = s.value.replace(/\D/g, "");
    const tail = digits.length >= 4 ? digits.slice(-4) : digits;
    result += `[${s.kind}:***${tail}]`;
    cursor = s.end;
  }
  result += text.slice(cursor);
  return result;
}

/**
 * Mask a customer identifier for logs. We never log the full synthetic ref.
 */
export function maskId(id: string): string {
  if (id.length <= 3) return "***";
  return `${id.slice(0, 2)}***${id.slice(-1)}`;
}
