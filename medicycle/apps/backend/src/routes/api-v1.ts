import { Router } from 'express';
import type { Logger } from 'pino';
import { APP_NAME } from '@medicycle/shared';
import type { Env } from '../config/env.js';
import { APP_VERSION } from '../lib/version.js';
import { adminRouter } from '../modules/admin/admin.routes.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { AuthService } from '../modules/auth/auth.service.js';
import type { ImageStorage } from '../modules/uploads/image-storage.js';
import { meRouter } from '../modules/users/me.routes.js';
import { ProfileService } from '../modules/users/profile.service.js';

export interface ApiDependencies {
  env: Env;
  logger: Logger;
  images: ImageStorage;
}

/** Root of the versioned API. Feature module routers are mounted here as they are built. */
export function apiV1Router({ env, logger, images }: ApiDependencies): Router {
  const router = Router();
  const audit = new AuditService(env, logger);
  const auth = new AuthService(env, images, logger, audit);
  const profiles = new ProfileService(env, images, logger);

  router.get('/', (_req, res) => {
    res.json({ name: APP_NAME, apiVersion: 'v1', version: APP_VERSION });
  });

  router.use('/auth', authRouter(env, auth, audit));
  router.use('/users/me', meRouter(env, auth, profiles, images, audit));
  router.use('/admin', adminRouter(env, images, audit));

  return router;
}
