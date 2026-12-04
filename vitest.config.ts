import { defineConfig } from "vitest/config";

/**
 * Vitest configuration.
 *
 * Tests run single-threaded per file by default with a global setup that brings
 * up an ephemeral database (see tests/setup/global-setup.ts). Integration and
 * invariant tests share one Postgres+PGlite instance; each test file isolates
 * its own data via unique call IDs / truncation in beforeEach.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    globalSetup: ["tests/setup/global-setup.ts"],
    setupFiles: ["tests/setup/env-setup.ts"],
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // Run test files sequentially: they share one database and one Redis, and
    // several tests deliberately exercise concurrency/races.
    fileParallelism: false,
    sequence: { concurrent: false },
    include: ["tests/**/*.test.ts"],
  },
});
