import { Router } from "express";
import { z } from "zod";
import type { AuditRepository } from "../../database/repositories/audit-repo.js";
import { ValidationError, NotFoundError } from "../../shared/errors.js";

/**
 * Incident Management routes.
 *
 * GET   /api/v1/incidents           - list (filter by status/severity/callId)
 * PATCH /api/v1/incidents/:id       - update status / notes / reviewer
 *
 * Reviewing an incident never mutates the underlying finding (original findings
 * are preserved) - the incident is a separate record linking to the finding.
 */

const ListQuery = z.object({
  status: z.enum(["OPEN", "INVESTIGATING", "RESOLVED", "FALSE_POSITIVE"]).optional(),
  severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"]).optional(),
  callId: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const UpdateBody = z.object({
  status: z.enum(["OPEN", "INVESTIGATING", "RESOLVED", "FALSE_POSITIVE"]).optional(),
  reviewerNotes: z.string().max(4000).optional(),
  reviewedBy: z.string().max(64).optional(),
});

export function createIncidentsRouter(audit: AuditRepository): Router {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const q = ListQuery.safeParse(req.query);
      if (!q.success) throw new ValidationError("Invalid query", q.error.issues);
      const { page, pageSize, ...filter } = q.data;
      const { items, total } = await audit.listIncidents(filter, pageSize, (page - 1) * pageSize);
      res.json({ page, pageSize, total, totalPages: Math.ceil(total / pageSize), items });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const body = UpdateBody.safeParse(req.body);
      if (!body.success) throw new ValidationError("Invalid incident update", body.error.issues);
      if (Object.keys(body.data).length === 0) throw new ValidationError("No updatable fields provided");
      const updated = await audit.updateIncident(req.params.id, body.data);
      res.json(updated);
    } catch (err) {
      if (err instanceof Error && err.message.includes("not found")) return next(new NotFoundError(err.message));
      next(err);
    }
  });

  return router;
}
