import { getConfig } from "./shared/config.js";
import { createLogger } from "./shared/logger.js";
import { createPrismaClient, disconnectPrisma } from "./database/client.js";
import { createRedisConnection, createHealthRedis } from "./queue/connection.js";
import { createEvaluationQueue } from "./queue/queues.js";
import { createApp } from "./api/app.js";

/**
 * API server entry point.
 *
 * Boots the Express API plus the Redis/BullMQ producer. The worker runs as a
 * SEPARATE process (see src/workers/worker-entry.ts), which is what lets API and
 * worker capacity scale independently.
 */

async function main(): Promise<void> {
  const cfg = getConfig();
  const logger = createLogger("api");

  const prisma = createPrismaClient();
  // Producer uses a blocking-safe connection; health probe uses its own.
  const redis = createRedisConnection(cfg);
  const redisHealth = createHealthRedis(cfg);
  const queue = createEvaluationQueue(redis, cfg);

  const app = createApp({ prisma, redis: redisHealth, queue });

  const server = app.listen(cfg.PORT, () => {
    logger.info({ port: cfg.PORT, env: cfg.NODE_ENV }, "API server listening");
  });

  const shutdown = async (sig: string) => {
    logger.info({ sig }, "shutting down API");
    server.close(async () => {
      await queue.close();
      redis.disconnect();
      redisHealth.disconnect();
      await disconnectPrisma();
      logger.info("shutdown complete");
      process.exit(0);
    });
    // Fail-safe if connections hang.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  process.on("unhandledRejection", (reason) => {
    // Never let an unhandled rejection silently kill the process.
    logger.error({ reason: String(reason) }, "unhandled promise rejection");
  });
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal startup error:", err);
  process.exit(1);
});
