import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import type { PrismaClient } from "@prisma/client";
import type IORedis from "ioredis";
import type { Queue } from "bullmq";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { getConfig } from "../shared/config.js";
import { createLogger } from "../shared/logger.js";
import { AppError } from "../shared/errors.js";
import { createHealthRouter } from "./routes/health.js";
import { createIngestRouter } from "./routes/ingest.js";
import { createCallsRouter } from "./routes/calls.js";
import { createPoliciesRouter } from "./routes/policies.js";
import { createIncidentsRouter } from "./routes/incidents.js";
import { createMonitoringRouter } from "./routes/monitoring.js";
import { IngestionService } from "../ingestion/service.js";
import { EvaluationProducer } from "../queue/producer.js";
import { PolicyRepository } from "../database/repositories/policy-repo.js";
import { AuditRepository } from "../database/repositories/audit-repo.js";
import { StatsService } from "../monitoring/stats.js";
import type { EvaluationJobData } from "../queue/queues.js";

/**
 * Express application factory.
 *
 * Security posture (Section 11):
 *  - helmet for sensible security headers
 *  - explicit, configurable CORS
 *  - per-IP rate limiting on ingestion
 *  - strict JSON body-size limit (large transcripts have a documented cap)
 *  - centralised error handler that NEVER leaks stack traces or PII
 *  - request logging via pino with redaction
 */

export interface AppDeps {
  prisma: PrismaClient;
  redis: IORedis;
  queue: Queue<EvaluationJobData>;
}

export function createApp(deps: AppDeps): Express {
  const cfg = getConfig();
  const logger = createLogger("api");
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: cfg.corsOrigins.includes("*") ? true : cfg.corsOrigins,
      methods: ["GET", "POST", "PATCH", "OPTIONS"],
    }),
  );
  app.use(express.json({ limit: "8mb" }));
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req.headers["x-request-id"] as string) ?? randomUUID(),
      autoLogging: { ignore: (req) => req.url === "/healthz" || req.url === "/readyz" },
    }),
  );

  // Rate limiter applies to write endpoints (ingestion) only.
  const ingestLimiter = rateLimit({
    windowMs: cfg.RATE_LIMIT_WINDOW_MS,
    max: cfg.RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests" } },
  });

  // Wiring.
  const ingestion = new IngestionService(deps.prisma);
  const producer = new EvaluationProducer(deps.queue, deps.prisma);
  const policies = new PolicyRepository(deps.prisma);
  const audit = new AuditRepository(deps.prisma);
  const stats = new StatsService(deps.prisma);

  // Mounted at root: the router itself declares /healthz and /readyz.
  app.use(createHealthRouter(deps.prisma, deps.redis));

  app.use("/api/v1/ingest", ingestLimiter, createIngestRouter(ingestion, producer));
  app.use("/api/v1/calls", createCallsRouter(deps.prisma));
  app.use("/api/v1/policies", createPoliciesRouter(policies));
  app.use("/api/v1/incidents", createIncidentsRouter(audit));
  app.use(
    "/api/v1/monitoring",
    createMonitoringRouter({ stats, prisma: deps.prisma, queue: deps.queue, redis: deps.redis }),
  );

  app.get("/", (_req, res) => {
    res.json({
      service: "yubi-voice-agent-safety",
      problem: "Problem 4 - AI Voice Agent Safety & Invariant Verification",
      endpoints: ["/healthz", "/readyz", "/api/v1/ingest", "/api/v1/calls", "/api/v1/policies", "/api/v1/incidents", "/api/v1/monitoring/dashboard"],
    });
  });

  // Optionally serve the built dashboard (single-container production mode).
  // Enabled only when the compiled frontend exists, so the dev server is
  // unaffected and tests never hit this path.
  const frontendDist = resolve(process.cwd(), "frontend", "dist");
  if (existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    // SPA fallback for client-side routes (excluding API + health).
    app.get(/^\/(?!api\/|healthz|readyz).*/, (_req, res) => {
      res.sendFile(resolve(frontendDist, "index.html"));
    });
  }

  // 404.
  app.use((req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.path}` } });
  });

  // Centralised error handler.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      logger.warn({ code: err.code, path: req.path, status: err.statusCode }, "request failed");
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    // Body-parser JSON syntax error surfaces as TypeError with status.
    const anyErr = err as { type?: string; status?: number; message?: string };
    if (anyErr?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "MALFORMED_JSON", message: "Request body is not valid JSON" } });
      return;
    }
    logger.error({ path: req.path, err: anyErr?.message }, "unhandled error");
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
  });

  return app;
}
