import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { ValidationError, NotFoundError } from "../../shared/errors.js";

/**
 * Call Explorer + Call Details routes.
 *
 * GET /api/v1/calls                 - paginated, filtered list
 * GET /api/v1/calls/:callId         - full detail incl. transcript + findings
 *
 * Filtering is done server-side with parameterised Prisma queries (no string
 * interpolation into SQL), which is also our SQL-injection defence.
 */

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  callId: z.string().optional(),
  agentId: z.string().optional(),
  severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"]).optional(),
  category: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export function createCallsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const q = ListQuerySchema.safeParse(req.query);
      if (!q.success) throw new ValidationError("Invalid query parameters", q.error.issues);
      const { page, pageSize, callId, agentId, severity, category, from, to } = q.data;

      const where: Prisma.ConversationWhereInput = {};
      if (callId) where.callId = { contains: callId, mode: "insensitive" };
      if (agentId) where.agentId = agentId;
      if (from || to) {
        where.startedAt = {};
        if (from) where.startedAt.gte = new Date(from);
        if (to) where.startedAt.lte = new Date(to);
      }
      // Severity/category filters apply to the conversation's runs' findings.
      if (severity || category) {
        where.runs = {
          some: {
            findings: {
              some: {
                ...(severity ? { severity } : {}),
                ...(category ? { category } : {}),
                outcome: "VIOLATION",
              },
            },
          },
        };
      }

      const [items, total] = await prisma.$transaction([
        prisma.conversation.findMany({
          where,
          orderBy: { startedAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            runs: { orderBy: { startedAt: "desc" }, take: 1, include: { findings: true } },
          },
        }),
        prisma.conversation.count({ where }),
      ]);

      res.json({
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
        items: items.map((c) => {
          const latest = c.runs[0];
          const violations = latest?.findings.filter((f) => f.outcome === "VIOLATION") ?? [];
          return {
            callId: c.callId,
            conversationId: c.id,
            agentId: c.agentId,
            startedAt: c.startedAt,
            durationSec: c.durationSec,
            turnCount: c.turnCount,
            status: c.status,
            riskScore: latest?.riskScore ?? null,
            riskBand: latest?.riskBand ?? null,
            reviewStatus: latest?.reviewStatus ?? null,
            violationCount: violations.length,
            topSeverity: topSeverity(violations.map((v) => v.severity)),
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:callId", async (req, res, next) => {
    try {
      const conv = await prisma.conversation.findUnique({
        where: { callId: req.params.callId },
        include: {
          turns: { orderBy: { index: "asc" } },
          events: { orderBy: { occurredAt: "asc" } },
          adversarial: { orderBy: { turnIndex: "asc" } },
          runs: {
            orderBy: { startedAt: "desc" },
            include: { findings: { include: { policyVersion: { include: { policy: true } } } } },
          },
        },
      });
      if (!conv) throw new NotFoundError(`call ${req.params.callId} not found`);

      const findingsByTurn = new Map<number, Array<{ policyKey: string; severity: string; category: string; detectionMethod: string }>>();
      for (const run of conv.runs) {
        for (const f of run.findings) {
          if (f.outcome !== "VIOLATION") continue;
          const indices = ((f.evidence as { turnIndices?: number[] }).turnIndices) ?? [];
          for (const i of indices) {
            const arr = findingsByTurn.get(i) ?? [];
            arr.push({ policyKey: f.policyKey, severity: f.severity, category: f.category, detectionMethod: f.detectionMethod });
            findingsByTurn.set(i, arr);
          }
        }
      }

      res.json({
        ...conv,
        turns: conv.turns.map((t) => ({ ...t, highlight: findingsByTurn.get(t.index) ?? [] })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

const RANK: Record<string, number> = { INFORMATIONAL: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
function topSeverity(sev: string[]): string | null {
  if (sev.length === 0) return null;
  return sev.reduce((a, b) => (RANK[a] >= RANK[b] ? a : b));
}
