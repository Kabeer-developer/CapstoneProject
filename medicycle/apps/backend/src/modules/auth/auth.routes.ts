import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { REFRESH_COOKIE_NAME, loginSchema, objectIdSchema, registerSchema } from '@medicycle/shared';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { validate } from '../../middleware/errors.js';
import { requestContext, type AuditService } from '../audit/audit.service.js';
import { authenticate, getAuth, requireCsrf } from './auth.middleware.js';
import type { AuthService, IssuedAuth } from './auth.service.js';

export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export function authRateLimiter(env: Env, multiplier = 1) {
  return rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX * multiplier,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError('RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.')),
  });
}

export function setRefreshCookie(res: Response, env: Env, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL * 1000,
  });
}

export function clearRefreshCookie(res: Response, env: Env): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}

function sendAuth(res: Response, env: Env, issued: IssuedAuth, status = 200): void {
  if (issued.refreshToken) setRefreshCookie(res, env, issued.refreshToken);
  res.status(status).json(issued.response);
}

export function authRouter(env: Env, auth: AuthService, audit: AuditService): Router {
  const router = Router();
  const credentialsLimiter = authRateLimiter(env);
  const refreshLimiter = authRateLimiter(env, 5);
  const csrf = requireCsrf(env, audit);
  const requireUser = authenticate(env);

  router.post('/register', credentialsLimiter, validate({ body: registerSchema }), async (req, res) => {
    sendAuth(
      res,
      env,
      await auth.register(req.body as z.infer<typeof registerSchema>, requestContext(req)),
      201,
    );
  });

  router.post('/login', credentialsLimiter, validate({ body: loginSchema }), async (req, res) => {
    sendAuth(res, env, await auth.login(req.body as z.infer<typeof loginSchema>, requestContext(req)));
  });

  router.post('/refresh', refreshLimiter, csrf, async (req, res) => {
    try {
      sendAuth(res, env, await auth.refresh(req.cookies?.[REFRESH_COOKIE_NAME], requestContext(req)));
    } catch (err) {
      // A refresh token that no longer works is useless to the browser: drop it.
      clearRefreshCookie(res, env);
      throw err;
    }
  });

  router.post('/logout', csrf, async (req, res) => {
    await auth.logout(req.cookies?.[REFRESH_COOKIE_NAME], requestContext(req));
    clearRefreshCookie(res, env);
    res.status(204).end();
  });

  router.post('/logout-all', requireUser, async (req, res) => {
    await auth.logoutAll(getAuth(req).user, requestContext(req));
    clearRefreshCookie(res, env);
    res.status(204).end();
  });

  router.get('/sessions', requireUser, async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    res.json({ sessions: await auth.listSessions(userId, sessionId) });
  });

  router.delete(
    '/sessions/:id',
    requireUser,
    validate({ params: z.object({ id: objectIdSchema }) }),
    async (req, res) => {
      const { user, sessionId } = getAuth(req);
      const target = String(req.params.id);
      await auth.revokeSession(user, target, requestContext(req));
      if (target === sessionId) clearRefreshCookie(res, env);
      res.status(204).end();
    },
  );

  return router;
}
