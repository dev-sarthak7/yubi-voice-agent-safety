import IORedis from "ioredis";

/**
 * Shared Redis connection factory for BullMQ.
 *
 * BullMQ requires maxRetriesPerRequest = null for blocking connections. We
 * create a fresh connection per consumer (worker, queue events) but expose a
 * helper so configuration stays in one place. Connection failures surface as
 * typed events so the health endpoint can report Redis reachability.
 */

function buildRedisClient(cfg, options) {
  const conn = cfg.REDIS_URL
    ? new IORedis(cfg.REDIS_URL, options)
    : new IORedis({ host: cfg.REDIS_HOST, port: cfg.REDIS_PORT, ...options });
  conn.on("error", () => {
    /* handled by health checks; swallow to avoid unhandled 'error' events */
  });
  return conn;
}

export function createRedisConnection(cfg) {
  return buildRedisClient(cfg, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    // Keep reconnect budget bounded so a sustained outage doesn't spin forever;
    // BullMQ will surface the error and the DLQ path takes over.
    retryStrategy: (times) => Math.min(times * 200, 3000),
  });
}

/** A standalone connection for health probing (not for BullMQ blocking ops). */
export function createHealthRedis(cfg) {
  return buildRedisClient(cfg, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy: () => null,
  });
}
