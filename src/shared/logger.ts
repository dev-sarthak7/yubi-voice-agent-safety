import pino from "pino";
import { getConfig } from "./config.js";

/**
 * Structured logger.
 *
 * PII-safe by construction: we NEVER log raw transcript text through this
 * logger. Callers pass identifiers and, at most, redacted snippets. The
 * redaction config below is a defensive backstop if a caller accidentally passes
 * a field named like a secret.
 */

let loggerInstance: pino.Logger | null = null;

export function createLogger(name = "app"): pino.Logger {
  const cfg = getConfig();
  return pino({
    name,
    level: cfg.LOG_LEVEL,
    // Force JSON in production/CI; pretty printing is intentionally omitted to
    // keep the dependency footprint small and reproducible.
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "*.apiKey",
        "*.api_key",
        "*.password",
        "*.transcript",
        "*.text",
        "customerRef",
      ],
      censor: "[REDACTED]",
    },
  });
}

export function getLogger(): pino.Logger {
  if (!loggerInstance) loggerInstance = createLogger("app");
  return loggerInstance;
}

/** Allow tests to swap in a silent logger. */
export function setLogger(l: pino.Logger): void {
  loggerInstance = l;
}
