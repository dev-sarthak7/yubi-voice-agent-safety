import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { generateDataset } from "./dataset.js";

/**
 * Write a synthetic dataset to benchmarks/data/*.json for reuse by load tests
 * and reproducible benchmarks. Usage: node benchmarks/generate-dataset.js [count]
 */
const count = Number(process.argv[2] ?? "100000");
const seed = Number(process.argv[3] ?? "12345");
const outDir = join(process.cwd(), "benchmarks", "data");
mkdirSync(outDir, { recursive: true });
const data = generateDataset({ count, seed, violationRate: 0.35, avgTurns: 10 });
const path = join(outDir, `calls-${count}.json`);
writeFileSync(path, JSON.stringify(data));
const bytes = JSON.stringify(data).length;
process.stdout.write(`wrote ${count} conversations (${(bytes / 1e6).toFixed(1)} MB) to ${path}\n`);
