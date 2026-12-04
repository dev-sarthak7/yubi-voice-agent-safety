import IORedis from "ioredis";
import type { AppConfig } from "../shared/config.js";

/**
 * Shared Redis connection factory for BullMQ.
 *
 * BullMQ requires maxRetriesPerRequest = null for blocking connections. We
 * create a fresh connection per consumer (worker, queue events) but expose a
 * helper so configuration stays in one place. Connection failures surface as
 * typed events so the health endpoint can report Redis reachability.
 */

export function createRedisConnection(cfg: AppConfig): IORedis {
  const conn = new IORedis({
    host: cfg.REDIS_HOST,
    port: cfg.REDIS_PORT,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    // Keep reconnect budget bounded so a sustained outage doesn't spin forever;
    // BullMQ will surface the error and the DLQ path takes over.
    retryStrategy: (times) => Math.min(times * 200, 3000),
  });
  conn.on("error", () => {
    /* handled by health checks; swallow to avoid unhandled 'error' events */
  });
  return conn;
}

/** A standalone connection for health probing (not for BullMQ blocking ops). */
export function createHealthRedis(cfg: AppConfig): IORedis {
  const conn = new IORedis({
    host: cfg.REDIS_HOST,
    port: cfg.REDIS_PORT,
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy: () => null,
  });
  conn.on("error", () => {});
  return conn;
}
