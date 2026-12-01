import { Router } from 'express';
import {
  changePasswordSchema,
  deactivateAccountSchema,
  securityActivityQuerySchema,
  updateProfileSchema,
  type ChangePasswordInput,
  type DeactivateAccountInput,
  type UpdateProfileInput,
} from '@medicycle/shared';
import type { z } from 'zod';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { validate } from '../../middleware/errors.js';
import { requestContext, type AuditService } from '../audit/audit.service.js';
import { authenticate, getAuth } from '../auth/auth.middleware.js';
import { authRateLimiter, clearRefreshCookie } from '../auth/auth.routes.js';
import type { AuthService } from '../auth/auth.service.js';
import type { ImageStorage } from '../uploads/image-storage.js';
import { singleImageUpload } from '../uploads/upload-middleware.js';
import type { ProfileService } from './profile.service.js';
import { toPublicUser } from './user.presenter.js';

/** Everything here acts on the signed-in user only (`/users/me`), so there is no id to tamper with. */
export function meRouter(
  env: Env,
  auth: AuthService,
  profiles: ProfileService,
  images: ImageStorage,
  audit: AuditService,
): Router {
  const router = Router();
  const sensitiveLimiter = authRateLimiter(env);

  router.use(authenticate(env));

  router.get('/', (req, res) => {
    res.json({ user: toPublicUser(getAuth(req).user, images) });
  });

  router.patch('/', validate({ body: updateProfileSchema }), async (req, res) => {
    const user = await profiles.update(getAuth(req).userId, req.body as UpdateProfileInput);
    res.json({ user: toPublicUser(user, images) });
  });

  router.put('/avatar', singleImageUpload('avatar', env.MAX_UPLOAD_MB), async (req, res) => {
    if (!req.file) throw new AppError('VALIDATION_ERROR');
    const user = await profiles.setAvatar(getAuth(req).userId, req.file.buffer);
    res.json({ user: toPublicUser(user, images) });
  });

  router.delete('/avatar', async (req, res) => {
    const user = await profiles.removeAvatar(getAuth(req).userId);
    res.json({ user: toPublicUser(user, images) });
  });

  router.post('/password', sensitiveLimiter, validate({ body: changePasswordSchema }), async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    res.json(
      await auth.changePassword(userId, sessionId, req.body as ChangePasswordInput, requestContext(req)),
    );
  });

  router.post(
    '/deactivate',
    sensitiveLimiter,
    validate({ body: deactivateAccountSchema }),
    async (req, res) => {
      await auth.deactivate(getAuth(req).userId, req.body as DeactivateAccountInput, requestContext(req));
      clearRefreshCookie(res, env);
      res.status(204).end();
    },
  );

  router.get('/security-activity', validate({ query: securityActivityQuerySchema }), async (req, res) => {
    const query = req.query as unknown as z.infer<typeof securityActivityQuerySchema>;
    res.json(await audit.securityActivity(getAuth(req).userId, query));
  });

  return router;
}
