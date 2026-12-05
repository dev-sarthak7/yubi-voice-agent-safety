
import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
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

/**
 * Express application factory.
 *
 * Security:
 * - Helmet security headers
 * - Configurable CORS
 * - Rate limiting on ingestion
 * - JSON body-size limit
 * - Centralised error handling
 * - Structured request logging
 */

export function createApp(deps) {
  const cfg = getConfig();
  const logger = createLogger("api");
  const app = express();

  app.disable("x-powered-by");

  // Security middleware. Disable upgrade-insecure-requests and HSTS because
  // the container serves plain HTTP directly (put TLS termination in front).
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          "upgrade-insecure-requests": null,
        },
      },
      strictTransportSecurity: false,
    }),
  );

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
      genReqId: (req) => req.headers["x-request-id"] ?? randomUUID(),
      autoLogging: {
        ignore: (req) =>
          req.url === "/healthz" || req.url === "/readyz",
      },
    }),
  );

  // Rate limiter for ingestion endpoints.
  const ingestLimiter = rateLimit({
    windowMs: cfg.RATE_LIMIT_WINDOW_MS,
    max: cfg.RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests",
      },
    },
  });

  // Initialize application services.
  const ingestion = new IngestionService(deps.prisma);
  const producer = new EvaluationProducer(deps.queue, deps.prisma);
  const policies = new PolicyRepository(deps.prisma);
  const audit = new AuditRepository(deps.prisma);
  const stats = new StatsService(deps.prisma);

  // Health and readiness endpoints.
  app.use(createHealthRouter(deps.prisma, deps.redis));

  // API routes.
  app.use(
    "/api/v1/ingest",
    ingestLimiter,
    createIngestRouter(ingestion, producer),
  );

  app.use(
    "/api/v1/calls",
    createCallsRouter(deps.prisma),
  );

  app.use(
    "/api/v1/policies",
    createPoliciesRouter(policies),
  );

  app.use(
    "/api/v1/incidents",
    createIncidentsRouter(audit),
  );

  app.use(
    "/api/v1/monitoring",
    createMonitoringRouter({
      stats,
      prisma: deps.prisma,
      queue: deps.queue,
      redis: deps.redis,
    }),
  );

  // --------------------------------------------------
  // FRONTEND STATIC FILE SERVING
  // --------------------------------------------------

  const frontendDist = resolve(
    process.cwd(),
    "frontend",
    "dist",
  );

  const frontendExists = existsSync(
    resolve(frontendDist, "index.html"),
  );

  if (frontendExists) {
    // Serve React production assets.
    app.use(express.static(frontendDist));

    // React Router SPA fallback.
    // Excludes API and health endpoints.
    app.get(
      /^\/(?!api\/|healthz$|readyz$).*/,
      (_req, res) => {
        res.sendFile(
          resolve(frontendDist, "index.html"),
        );
      },
    );
  }

  // Root API information is only used when the frontend
  // production build is unavailable.
  app.get("/", (_req, res) => {
    res.json({
      service: "yubi-voice-agent-safety",
      problem:
        "Problem 4 - AI Voice Agent Safety & Invariant Verification",
      endpoints: [
        "/healthz",
        "/readyz",
        "/api/v1/ingest",
        "/api/v1/calls",
        "/api/v1/policies",
        "/api/v1/incidents",
        "/api/v1/monitoring/dashboard",
      ],
    });
  });

  // 404 handler.
  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: `No route for ${req.method} ${req.path}`,
      },
    });
  });

  // Centralised error handler.
  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      logger.warn(
        {
          code: err.code,
          path: req.path,
          status: err.statusCode,
        },
        "request failed",
      );

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });

      return;
    }

    // Handle malformed JSON.
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({
        error: {
          code: "MALFORMED_JSON",
          message: "Request body is not valid JSON",
        },
      });

      return;
    }

    // Handle unexpected errors without exposing internals.
    logger.error(
      {
        path: req.path,
        err: err?.message,
      },
      "unhandled error",
    );

    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    });
  });

  return app;
}
