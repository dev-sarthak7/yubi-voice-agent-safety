import { createPrismaClient, disconnectPrisma } from "../src/database/client.js";
import { PolicyRepository } from "../src/database/repositories/policy-repo.js";
import { POLICY_SEEDS } from "../src/policies/catalog.js";
import { createLogger } from "../src/shared/logger.js";

/**
 * Seed the policy catalog into the database.
 *
 * Idempotent: for each policy key we only insert a version if the key does not
 * exist yet, so running the seed repeatedly does not pile up versions. To change
 * a policy after seeding, use the Policy Management API (which appends versions
 * and audit entries).
 */
export async function seedPolicies(prisma = createPrismaClient()): Promise<{ created: number; skipped: number }> {
  const repo = new PolicyRepository(prisma);
  let created = 0;
  let skipped = 0;
  for (const seed of POLICY_SEEDS) {
    const existing = await repo.getByKey(seed.key);
    if (existing && existing.versions.length > 0) {
      skipped += 1;
      continue;
    }
    await repo.createVersion({
      policyKey: seed.key,
      category: seed.category,
      title: seed.title,
      description: seed.description,
      severity: seed.severity,
      enabled: seed.enabled,
      rule: seed.rule,
      explanation: seed.explanation,
      actor: "seed",
      changeNote: "initial seed",
    });
    created += 1;
  }
  return { created, skipped };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const logger = createLogger("seed");
  const prisma = createPrismaClient();
  seedPolicies(prisma)
    .then((res) => {
      logger.info(res, "policy seed complete");
    })
    .finally(async () => {
      await disconnectPrisma();
    });
}
