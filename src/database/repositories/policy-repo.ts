import type { PrismaClient } from "@prisma/client";
import type { PolicyDef } from "../../evaluation/deterministic/engine.js";
import type { RuleSpec } from "../../evaluation/deterministic/rule-kinds.js";
import { assertSeverity } from "../../evaluation/risk/severity.js";

/**
 * Policy repository.
 *
 * Policies are versioned: Policy is the logical identity, PolicyVersion is an
 * immutable snapshot. The engine always reads the latest enabled PolicyVersion
 * per policy. Writing a new version appends to PolicyAuditLog so every change is
 * traceable (invariant #10).
 */

export interface LoadedPolicy extends PolicyDef {
  id: string;
  policyId: string;
}

export class PolicyRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** Load the latest version of every policy as engine-ready defs. */
  async loadActivePolicies(): Promise<LoadedPolicy[]> {
    const policies = await this.prisma.policy.findMany({
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    const out: LoadedPolicy[] = [];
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
        rule: v.rule as RuleSpec,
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

  async getByKey(key: string) {
    return this.prisma.policy.findUnique({
      where: { key },
      include: { versions: { orderBy: { version: "desc" } } },
    });
  }

  /**
   * Create a new version of a policy. Always appends an audit-log entry.
   * Runs in a transaction so the version row and its audit entry are atomic.
   */
  async createVersion(params: {
    policyKey: string;
    category?: string;
    title?: string;
    description?: string;
    severity: string;
    enabled: boolean;
    rule: RuleSpec;
    explanation: string;
    actor: string;
    changeNote?: string;
  }) {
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
          rule: params.rule as object,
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
          before: latest ? ({ severity: latest.severity, enabled: latest.enabled } as object) : undefined,
          after: { severity: params.severity, enabled: params.enabled } as object,
        },
      });
      return created;
    });
  }

  /** Toggle enabled state by creating a NEW version (never mutate history). */
  async setEnabled(policyKey: string, enabled: boolean, actor: string) {
    const policy = await this.getByKey(policyKey);
    if (!policy) throw new Error(`unknown policy ${policyKey}`);
    const latest = policy.versions[0];
    if (!latest) throw new Error(`policy ${policyKey} has no versions`);
    return this.createVersion({
      policyKey,
      category: policy.category,
      title: policy.title,
      description: policy.description,
      severity: latest.severity,
      enabled,
      rule: latest.rule as RuleSpec,
      explanation: latest.explanation,
      actor,
      changeNote: `${enabled ? "enable" : "disable"} by ${actor}`,
    });
  }

  /** Change severity by creating a NEW version. */
  async setSeverity(policyKey: string, severity: string, actor: string) {
    const policy = await this.getByKey(policyKey);
    if (!policy) throw new Error(`unknown policy ${policyKey}`);
    const latest = policy.versions[0];
    if (!latest) throw new Error(`policy ${policyKey} has no versions`);
    return this.createVersion({
      policyKey,
      category: policy.category,
      title: policy.title,
      description: policy.description,
      severity,
      enabled: latest.enabled,
      rule: latest.rule as RuleSpec,
      explanation: latest.explanation,
      actor,
      changeNote: `severity ${latest.severity} -> ${severity} by ${actor}`,
    });
  }

  async auditTrail(policyKey?: string, limit = 100) {
    return this.prisma.policyAuditLog.findMany({
      where: policyKey ? { policyKey } : undefined,
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }
}
