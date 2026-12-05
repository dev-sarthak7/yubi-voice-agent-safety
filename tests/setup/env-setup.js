/**
 * Per-worker environment setup. Runs in each test worker BEFORE the test module
 * imports config, so the memoised config picks up the test DATABASE_URL the
 * global setup exported.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "silent";
process.env.AI_ENABLED = "false";
process.env.PROCESSING_VERSION = "ptest";
// Isolate the test queue from any dev/prod queue and from stray workers.
process.env.QUEUE_NAME = "evaluation-test";

// The global setup starts an ephemeral PGlite-over-TCP server on a dynamically
// chosen port and records it in a file. Test workers run in separate processes
// and do not inherit the setup process's mutated env, so we reconstruct the URL
// from that file (falling back to a fixed default).
import { testDatabaseUrl } from "./port-file.js";
if (!(process.env.TEST_USE_EXTERNAL_DB === "1" && process.env.DATABASE_URL)) {
  process.env.DATABASE_URL = testDatabaseUrl();
  // Single-threaded PGlite WASM engine requires serialised pool access.
  process.env.DB_POOL_MAX = "1";
}
process.env.REDIS_HOST = process.env.REDIS_HOST ?? "127.0.0.1";
process.env.REDIS_PORT = process.env.REDIS_PORT ?? "6379";
