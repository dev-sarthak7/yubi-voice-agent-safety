import type { PrismaClient } from "@prisma/client";

/**
 * Analytics service.
 *
 * All dashboard numbers are computed from persisted rows via aggregation queries
 * - never hardcoded (spec Section 9). The queries are written to use indexed
 * columns so they stay fast as data grows.
 */

export interface DashboardStats {
  totalCalls: number;
  callsAwaitingEvaluation: number;
  totalViolations: number;
  criticalIncidents: number;
  openIncidents: number;
  complianceRate: number; // 0..1
  avgProcessingLatencyMs: number | null;
  avgRiskScore: number | null;
}

export class StatsService {
  constructor(private readonly prisma: PrismaClient) {}

  async dashboard(): Promise<DashboardStats> {
    const [
      totalCalls,
      awaiting,
      totalViolations,
      criticalIncidents,
      openIncidents,
      completedRuns,
      runsWithFindings,
      latency,
      risk,
    ] = await this.prisma.$transaction([
      this.prisma.conversation.count(),
      this.prisma.conversation.count({ where: { status: { in: ["RECEIVED", "QUEUED", "PROCESSING"] } } }),
      this.prisma.finding.count({ where: { outcome: "VIOLATION" } }),
      this.prisma.finding.count({ where: { severity: "CRITICAL", outcome: "VIOLATION" } }),
      this.prisma.incident.count({ where: { status: { in: ["OPEN", "INVESTIGATING"] } } }),
      this.prisma.evaluationRun.count({ where: { status: "COMPLETED" } }),
      this.prisma.evaluationRun.count({ where: { status: "COMPLETED", riskScore: { gt: 0 } } }),
      this.prisma.evaluationRun.aggregate({ where: { status: "COMPLETED" }, _avg: { durationMs: true } }),
      this.prisma.evaluationRun.aggregate({ where: { status: "COMPLETED" }, _avg: { riskScore: true } }),
    ]);

    const complianceRate = completedRuns === 0 ? 1 : (completedRuns - runsWithFindings) / completedRuns;

    return {
      totalCalls,
      callsAwaitingEvaluation: awaiting,
      totalViolations,
      criticalIncidents,
      openIncidents,
      complianceRate: Math.round(complianceRate * 10000) / 10000,
      avgProcessingLatencyMs: latency._avg.durationMs ?? null,
      avgRiskScore: risk._avg.riskScore ?? null,
    };
  }

  /** Violations over the last N days, grouped by day and severity. */
  async violationTrend(days = 14) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.$queryRaw<
      Array<{ day: Date; severity: string; count: bigint }>
    >`SELECT date_trunc('day', "createdAt") AS day, severity::text AS severity, COUNT(*)::bigint AS count
        FROM findings
        WHERE outcome = 'VIOLATION' AND "createdAt" >= ${since}
        GROUP BY 1, 2
        ORDER BY 1 ASC`;
    // Re-shape into { day, CRITICAL, HIGH, ... }
    const byDay = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const key = new Date(r.day).toISOString().slice(0, 10);
      const entry = byDay.get(key) ?? {};
      entry[r.severity] = Number(r.count);
      byDay.set(key, entry);
    }
    return [...byDay.entries()].map(([day, counts]) => ({
      day,
      CRITICAL: counts.CRITICAL ?? 0,
      HIGH: counts.HIGH ?? 0,
      MEDIUM: counts.MEDIUM ?? 0,
      LOW: counts.LOW ?? 0,
      INFORMATIONAL: counts.INFORMATIONAL ?? 0,
    }));
  }

  async severityDistribution() {
    const rows = await this.prisma.finding.groupBy({
      by: ["severity"],
      where: { outcome: "VIOLATION" },
      _count: { _all: true },
    });
    const dist: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFORMATIONAL: 0 };
    for (const r of rows) dist[r.severity] = r._count._all;
    return dist;
  }

  async categoryDistribution() {
    const rows = await this.prisma.finding.groupBy({
      by: ["category"],
      where: { outcome: "VIOLATION" },
      _count: { _all: true },
    });
    return rows.map((r) => ({ category: r.category, count: r._count._all })).sort((a, b) => b.count - a.count);
  }

  async agentRisk(limit = 10) {
    // Join findings -> evaluation runs -> conversations to attribute per agent.
    const rows = await this.prisma.$queryRaw<Array<{ agentId: string; risk: number; findings: bigint }>>`
      SELECT c."agentId" AS "agentId",
             COALESCE(AVG(r."riskScore"), 0)::float8 AS risk,
             COUNT(f.id)::bigint AS findings
      FROM findings f
      JOIN evaluation_runs r ON r.id = f."runId"
      JOIN conversations c ON c.id = r."conversationId"
      WHERE f.outcome = 'VIOLATION'
      GROUP BY c."agentId"
      ORDER BY risk DESC
      LIMIT ${limit}`;
    return rows.map((r) => ({ agentId: r.agentId, avgRisk: r.risk, findings: Number(r.findings) }));
  }

  async unresolvedCritical(limit = 50) {
    return this.prisma.incident.findMany({
      where: { severity: "CRITICAL", status: { in: ["OPEN", "INVESTIGATING"] } },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }
}
