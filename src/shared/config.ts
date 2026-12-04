import { z } from "zod";
import dotenv from "dotenv";

dotenv.config();

/**
 * Central, validated configuration. Every environment variable the system reads
 * is declared here and validated with Zod at boot. If something is missing or
 * malformed the process fails fast with a readable error instead of throwing a
 * confusing "undefined is not a function" deep inside the pipeline.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  // When set, enables the ephemeral PGlite-over-TCP harness used for local /
  // CI verification in environments where a native Postgres server is absent.
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),

  REDIS_HOST: z.string().default("127.0.0.1"),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_URL: z.string().optional(),

  // Worker / queue tuning. Concurrency is intentionally configurable so the
  // benchmark suite can sweep it (Section 10).
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(8),
  QUEUE_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  QUEUE_BACKOFF_MS: z.coerce.number().int().positive().default(1000),
  QUEUE_DLQ_NAME: z.string().default("evaluation-dlq"),

  // Rate limiting (requests per window per IP).
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),

  CORS_ORIGINS: z.string().default("*"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  // Optional contextual AI layer. Absence of an API key must NOT break anything.
  AI_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AI_PROVIDER: z.string().default("noop"),
  AI_MODEL: z.string().default("none"),
  AI_API_KEY: z.string().optional(),
  AI_BASE_URL: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(12_000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).default(2),

  // Processing version lets us re-run evaluations without clobbering history.
  PROCESSING_VERSION: z.string().default("p1"),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  corsOrigins: string[];
  redisConnection: { host: string; port: number };
};

export function loadConfig(overrides: Record<string, unknown> = {}): AppConfig {
  const parsed = EnvSchema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const env = parsed.data;
  const corsOrigins = env.CORS_ORIGINS === "*" ? ["*"] : env.CORS_ORIGINS.split(",").map((s) => s.trim());
  return {
    ...env,
    corsOrigins,
    redisConnection: env.REDIS_URL
      ? ({ url: env.REDIS_URL } as unknown as { host: string; port: number })
      : { host: env.REDIS_HOST, port: env.REDIS_PORT },
  };
}

let cached: AppConfig | null = null;
export function getConfig(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}

/** For tests: reset the memoised config after mutating process.env. */
export function resetConfig(): void {
  cached = null;
}
