import { Router } from 'express';
import {
  ADMIN_ROLES,
  auditQuerySchema,
  objectIdSchema,
  suspendUserSchema,
  type AuditQuery,
  type SuspendUserInput,
} from '@medicycle/shared';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { validate } from '../../middleware/errors.js';
import { requestContext, type AuditService } from '../audit/audit.service.js';
import { authenticate, getAuth, requireRole } from '../auth/auth.middleware.js';
import type { ImageStorage } from '../uploads/image-storage.js';
import { toPublicUser } from '../users/user.presenter.js';
import { suspendUser, unsuspendUser } from './admin.service.js';

const idParams = validate({ params: z.object({ id: objectIdSchema }) });

export function adminRouter(env: Env, images: ImageStorage, audit: AuditService): Router {
  const router = Router();
  router.use(authenticate(env), requireRole(audit, ...ADMIN_ROLES));

  router.get('/ping', (req, res) => {
    res.json({ ok: true, role: getAuth(req).role });
  });

  router.post('/users/:id/suspend', idParams, validate({ body: suspendUserSchema }), async (req, res) => {
    const { reason } = req.body as SuspendUserInput;
    const user = await suspendUser(
      getAuth(req).userId,
      String(req.params.id),
      reason,
      audit,
      requestContext(req),
    );
    res.json({ user: toPublicUser(user, images) });
  });

  router.post('/users/:id/unsuspend', idParams, async (req, res) => {
    const user = await unsuspendUser(getAuth(req).userId, String(req.params.id), audit, requestContext(req));
    res.json({ user: toPublicUser(user, images) });
  });

  router.get('/audit-events', validate({ query: auditQuerySchema }), async (req, res) => {
    res.json(await audit.list(req.query as unknown as AuditQuery));
  });

  router.post('/audit-events/verify', async (req, res) => {
    const result = await audit.verify();
    const auth = getAuth(req);
    await audit.record({
      action: result.ok ? 'audit.chain.verified' : 'audit.chain.broken',
      outcome: result.ok ? 'success' : 'failure',
      actor: { id: auth.userId, role: auth.role },
      metadata: { checked: result.checked, brokenAtSeq: result.brokenAtSeq, reason: result.reason },
      context: requestContext(req),
    });
    res.json(result);
  });

  router.get('/audit-events/:id', idParams, async (req, res) => {
    res.json({ event: await audit.get(String(req.params.id)) });
  });

  return router;
}
