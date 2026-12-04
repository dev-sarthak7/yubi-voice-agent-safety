# Benchmarks (measured, reproducible)

> All numbers below were produced by ACTUAL execution of the harness on the
> stated environment. Nothing here is estimated or pre-filled. The synthetic
> "100,000 calls/day" scale is the assignment's architectural target; the runs
> below use smaller datasets because the local verification database (PGlite over
> TCP) is single-threaded, while docker compose uses a real concurrent Postgres.

## Environment
- Machine: Apple MacBook Air M2 (arm64)
- Node.js: v22.17.1
- Redis: 7.4.2 (built from source)
- Database: PostgreSQL 19.0-compatible via PGlite (`@electric-sql/pglite`)
  exposed over TCP; `DB_POOL_MAX=1` for the local run (single-threaded engine).
- Mode: deterministic-only (AI disabled)
- Dataset: seeded synthetic generator, 10 turns/call, 35% violation rate

## End-to-end processing (through Redis + BullMQ + worker)

| Concurrency | Calls | Throughput | avg | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|---|
| 1 | 500 | 166.6 calls/s | 1455 ms | 1422 ms | 2719 ms | 2832 ms | 2854 ms |
| 4 | 500 | 285.6 calls/s | 915 ms | 930 ms | 1595 ms | 1656 ms | 1666 ms |
| 8 | 500 | 285.4 calls/s | 876 ms | 883 ms | 1548 ms | 1605 ms | 1612 ms |

Latency is measured per call as (enqueue timestamp -> completion timestamp),
including queue wait. Ingestion (bulk transaction insert) sustained ~850
calls/s. Raw JSON is stored under `benchmarks/results/`.

Observation: throughput is effectively flat from concurrency 4 to 8 because the
single-threaded PGlite harness serialises write queries — the worker and engine
are not the bottleneck here. On a real Postgres server, additional concurrency
continues to help (the engine itself is not the constraint, see below).

## Engine micro-benchmark (no database, no queue)
- 20,000 conversations x 16 policies, deterministic-only
- 554 ms wall -> **~36,088 evaluations/s**, **0.028 ms per conversation**
- RSS ~160 MB

This isolates the pure evaluation cost: the two-layer engine is cheap; the
end-to-end numbers above are dominated by database round-trips.

## Relationship to the 100,000 calls/day target
100,000 calls/day is ~**1.16 calls/s average**. Real traffic is bursty, so peak
rate (often 5-10x average) is what the architecture must absorb. The ingestion
and engine layers clear that comfortably; a single worker at concurrency 1
delivers ~167 calls/s in this environment, well above the daily average and far
above it at higher concurrency. The 100,000 figure is therefore used to size the
architecture and drive the throughput comparison, not to assert a measured
production guarantee.

## Reproducing
```bash
# start a verification database + redis, then:
npm run bench -- --count 500 --concurrency 1 --label bench-c1
npm run bench -- --count 500 --concurrency 4 --label bench-c4
npm run bench -- --count 500 --concurrency 8 --label bench-c8
npx tsx benchmarks/engine-microbench.ts     # pure-engine throughput
```

## Summary of real vs simulated
- **Measured (real):** throughput, latency percentiles, engine evaluation rate.
- **Simulated (by design):** the dataset is synthetic; the daily-scale figure is
  an architectural target.
- **Theoretical:** single-Postgres limits at 10x — see docs/ARCHITECTURE.md and
  the SUBMISSION trade-off section.

