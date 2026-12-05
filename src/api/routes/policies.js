import { Router } from "express";
import { z } from "zod";
import { ValidationError, NotFoundError } from "../../shared/errors.js";

/**
 * Policy Management routes.
 *
 * GET    /api/v1/policies              - list policies + versions
 * GET    /api/v1/policies/:key         - one policy with version history
 * POST   /api/v1/policies/:key/enable  - enable (creates a new version)
 * POST   /api/v1/policies/:key/disable - disable (creates a new version)
 * PATCH  /api/v1/policies/:key/severity- change severity (creates a new version)
 * GET    /api/v1/policies/audit        - policy audit-log trail
 *
 * Every mutation goes through PolicyRepository which appends a new immutable
 * version AND an audit-log entry (invariant #10). History is never mutated.
 */

const SeveritySchema = z.object({ severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"]) });
const ActorSchema = z.object({ actor: z.string().min(1).max(64).default("operator") });

export function createPoliciesRouter(policies) {
  const router = Router();

  router.get("/", async (_req, res, next) => {
    try {
      res.json({ items: await policies.listPolicies() });
    } catch (err) {
      next(err);
    }
  });

  // NOTE: declared before "/:key" so "/audit" is not captured as a key.
  router.get("/audit", async (req, res, next) => {
    try {
      const key = typeof req.query.policyKey === "string" ? req.query.policyKey : undefined;
      res.json({ items: await policies.auditTrail(key, 200) });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:key", async (req, res, next) => {
    try {
      const p = await policies.getByKey(req.params.key);
      if (!p) throw new NotFoundError(`policy ${req.params.key} not found`);
      res.json(p);
    } catch (err) {
      next(err);
    }
  });

  async function handleToggle(req, res, next, enabled) {
    try {
      const actor = ActorSchema.parse(req.body ?? {}).actor;
      res.json(await policies.setEnabled(req.params.key, enabled, actor));
    } catch (err) {
      if (err instanceof z.ZodError) return next(new ValidationError("Invalid actor payload", err.issues));
      next(err);
    }
  }

  router.post("/:key/enable", (req, res, next) => handleToggle(req, res, next, true));

  router.post("/:key/disable", (req, res, next) => handleToggle(req, res, next, false));

  router.patch("/:key/severity", async (req, res, next) => {
    try {
      const { severity } = SeveritySchema.parse(req.body);
      const actor = ActorSchema.parse(req.body ?? {}).actor;
      res.json(await policies.setSeverity(req.params.key, severity, actor));
    } catch (err) {
      if (err instanceof z.ZodError) return next(new ValidationError("Invalid severity payload", err.issues));
      next(err);
    }
  });

  return router;
}
