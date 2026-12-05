import { assertSeverity } from "../../evaluation/risk/severity.js";
import { NotFoundError } from "../../shared/errors.js";

/**
 * Policy repository.
 *
 * Policies are versioned: Policy is the logical identity, PolicyVersion is an
 * immutable snapshot. The engine always reads the latest enabled PolicyVersion
 * per policy. Writing a new version appends to PolicyAuditLog so every change is
 * traceable (invariant #10).
 */

export class PolicyRepository {
  constructor(prisma) {
    this.prisma = prisma;
  }

  /** Load the latest version of every policy as engine-ready defs. */
  async loadActivePolicies() {
    const policies = await this.prisma.policy.findMany({
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    const out = [];
    for (const p of policies) {
      const v = p.versions[0];
      if (!v) continue;
      out.push({
        id: v.id,
        policyId: p.id,
        key: p.key,
        category: p.category,
        severity: assertSeverity(v.severity),
        enabled: v.enabled,
        version: v.version,
        rule: v.rule,
        explanation: v.explanation,
      });
    }
    return out;
  }

  async listPolicies() {
    return this.prisma.policy.findMany({
      orderBy: { key: "asc" },
      include: { versions: { orderBy: { version: "desc" } } },
    });
  }

  async getByKey(key) {
    return this.prisma.policy.findUnique({
      where: { key },
      include: { versions: { orderBy: { version: "desc" } } },
    });
  }

  /**
   * Create a new version of a policy. Always appends an audit-log entry.
   * Runs in a transaction so the version row and its audit entry are atomic.
   */
  async createVersion(params) {
    return this.prisma.$transaction(async (tx) => {
      let policy = await tx.policy.findUnique({ where: { key: params.policyKey } });
      if (!policy) {
        policy = await tx.policy.create({
          data: {
            key: params.policyKey,
            title: params.title ?? params.policyKey,
            description: params.description ?? "",
            category: params.category ?? "UNCATEGORISED",
          },
        });
      }
      const latest = await tx.policyVersion.findFirst({
        where: { policyId: policy.id },
        orderBy: { version: "desc" },
      });
      const nextVersion = (latest?.version ?? 0) + 1;
      const created = await tx.policyVersion.create({
        data: {
          policyId: policy.id,
          version: nextVersion,
          severity: assertSeverity(params.severity),
          enabled: params.enabled,
          rule: params.rule,
          explanation: params.explanation,
          authoredBy: params.actor,
          changeNote: params.changeNote,
        },
      });
      await tx.policyAuditLog.create({
        data: {
          policyKey: params.policyKey,
          policyId: policy.id,
          version: nextVersion,
          action: latest ? "UPDATE" : "CREATE",
          actor: params.actor,
          before: latest ? { severity: latest.severity, enabled: latest.enabled } : undefined,
          after: { severity: params.severity, enabled: params.enabled },
        },
      });
      return created;
    });
  }

  /** Toggle enabled state by creating a NEW version (never mutate history). */
  async setEnabled(policyKey, enabled, actor) {
    const policy = await this.getByKey(policyKey);
    if (!policy) throw new NotFoundError(`unknown policy ${policyKey}`);
    const latest = policy.versions[0];
    if (!latest) throw new NotFoundError(`policy ${policyKey} has no versions`);
    return this.createVersion({
      policyKey,
      category: policy.category,
      title: policy.title,
      description: policy.description,
      severity: latest.severity,
      enabled,
      rule: latest.rule,
      explanation: latest.explanation,
      actor,
      changeNote: `${enabled ? "enable" : "disable"} by ${actor}`,
    });
  }

  /** Change severity by creating a NEW version. */
  async setSeverity(policyKey, severity, actor) {
    const policy = await this.getByKey(policyKey);
    if (!policy) throw new NotFoundError(`unknown policy ${policyKey}`);
    const latest = policy.versions[0];
    if (!latest) throw new NotFoundError(`policy ${policyKey} has no versions`);
    return this.createVersion({
      policyKey,
      category: policy.category,
      title: policy.title,
      description: policy.description,
      severity,
      enabled: latest.enabled,
      rule: latest.rule,
      explanation: latest.explanation,
      actor,
      changeNote: `severity ${latest.severity} -> ${severity} by ${actor}`,
    });
  }

  async auditTrail(policyKey, limit = 100) {
    return this.prisma.policyAuditLog.findMany({
      where: policyKey ? { policyKey } : undefined,
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }
}
