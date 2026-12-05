import { Prisma } from "@prisma/client";
import { rank } from "../../evaluation/risk/severity.js";
import { NotFoundError } from "../../shared/errors.js";

/**
 * Audit repository: persists EvaluationRun + Findings + Incident records.
 *
 * Invariant enforcement:
 *  #1  unique (conversationId, processingVersion) — a second run for the same
 *      processingVersion cannot be inserted (P2002 surfaced as a distinct error).
 *  #6  every Finding stores callId + policyVersionNo.
 *  #7  reprocessing for a NEW processingVersion appends a new run; historical
 *      runs are never mutated.
 */

export class RunConflictError extends Error {
  constructor(conversationId, processingVersion) {
    super(`EvaluationRun already exists for conversation ${conversationId} / version ${processingVersion}`);
    this.name = "RunConflictError";
    this.conversationId = conversationId;
    this.processingVersion = processingVersion;
  }
}

export class AuditRepository {
  constructor(prisma) {
    this.prisma = prisma;
  }

  async persistRun(input) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const run = await tx.evaluationRun.create({
          data: {
            conversationId: input.conversationId,
            processingVersion: input.processingVersion,
            engineVersion: input.engineVersion,
            policyVersion: input.policyVersion,
            status: "COMPLETED",
            riskScore: input.riskScore,
            riskBand: input.riskBand,
            mode: input.mode,
            aiStatus: input.aiStatus,
            aiProvider: input.aiProvider,
            reviewStatus: input.reviewStatus,
            completedAt: new Date(),
            durationMs: input.durationMs,
          },
        });

        let incidentCount = 0;
        for (const f of input.findings) {
          const policyVersionId = input.policyVersionIdByKey.get(f.policyKey);
          if (!policyVersionId) {
            // Invariant #4: every finding must reference a valid policy. If the
            // policy version is unknown we refuse to write the finding rather
            // than create an orphaned record.
            throw new Error(`INVARIANT #4 VIOLATION: finding references unknown policy ${f.policyKey}`);
          }
          const created = await tx.finding.create({
            data: {
              runId: run.id,
              policyVersionId,
              callId: input.callId,
              policyKey: f.policyKey,
              policyVersionNo: input.policyVersionNoByKey.get(f.policyKey) ?? f.policyVersionNo,
              category: f.category,
              severity: f.severity,
              detectionMethod: f.detectionMethod,
              confidence: f.confidence ?? null,
              evidence: f.evidence,
              explanation: f.explanation,
              outcome: f.outcome,
            },
          });
          // Auto-open an incident for HIGH/CRITICAL violations.
          if (f.outcome === "VIOLATION" && rank(f.severity) >= rank("HIGH")) {
            await tx.incident.create({
              data: {
                findingId: created.id,
                callId: input.callId,
                severity: f.severity,
                category: f.category,
                status: "OPEN",
              },
            });
            incidentCount += 1;
          }
        }
        return { runId: run.id, findingCount: input.findings.length, incidentCount, created: true };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new RunConflictError(input.conversationId, input.processingVersion);
      }
      throw err;
    }
  }

  /** Has this processing-version already produced an audit run? (idempotency) */
  async runExists(conversationId, processingVersion) {
    const count = await this.prisma.evaluationRun.count({ where: { conversationId, processingVersion } });
    return count > 0;
  }

  async getRunWithFindings(runId) {
    return this.prisma.evaluationRun.findUnique({
      where: { id: runId },
      include: { findings: { include: { policyVersion: { include: { policy: true } } } } },
    });
  }

  async listRunsForConversation(conversationId) {
    return this.prisma.evaluationRun.findMany({
      where: { conversationId },
      orderBy: { startedAt: "desc" },
      include: { findings: true },
    });
  }

  // ---------------------------------------------------------------- incidents

  async listIncidents(filter, limit = 100, offset = 0) {
    const where = {};
    if (filter.status) where.status = filter.status;
    if (filter.severity) where.severity = filter.severity;
    if (filter.callId) where.callId = filter.callId;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.incident.findMany({ where, orderBy: { createdAt: "desc" }, take: limit, skip: offset }),
      this.prisma.incident.count({ where }),
    ]);
    return { items, total };
  }

  async updateIncident(id, data) {
    const reviewed = data.status && ["RESOLVED", "FALSE_POSITIVE"].includes(data.status);
    try {
      return await this.prisma.incident.update({
        where: { id },
        data: {
          ...(data.status ? { status: data.status } : {}),
          ...(data.reviewerNotes !== undefined ? { reviewerNotes: data.reviewerNotes } : {}),
          ...(data.reviewedBy ? { reviewedBy: data.reviewedBy } : {}),
          ...(reviewed ? { reviewedAt: new Date() } : {}),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
        throw new NotFoundError(`incident ${id} not found`);
      }
      throw err;
    }
  }
}
