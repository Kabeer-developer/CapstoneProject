import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { CSRF_HEADER, CSRF_HEADER_VALUE, type Role } from '@medicycle/shared';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { requestContext, type AuditService } from '../audit/audit.service.js';
import { User, type UserDocument } from '../users/user.model.js';
import { Session } from './session.model.js';
import { verifyAccessToken } from './tokens.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  role: Role;
  user: UserDocument;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw new AppError('UNAUTHORIZED');
  return req.auth;
}

/**
 * Accepts only `Authorization: Bearer <HS256 JWT>` and re-checks the database on every request:
 * account status, token version (password change / logout-all / suspension) and session validity.
 * The role used for authorization always comes from the database, never from the token.
 */
export function authenticate(env: Env): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const match = header ? /^Bearer ([A-Za-z0-9._-]+)$/.exec(header) : null;
    if (!match?.[1]) {
      next(new AppError('UNAUTHORIZED'));
      return;
    }
    const claims = verifyAccessToken(match[1], env.JWT_ACCESS_SECRET);

    const user = await User.findById(claims.sub);
    if (!user) throw new AppError('UNAUTHORIZED');
    if (user.status === 'suspended') throw new AppError('ACCOUNT_SUSPENDED');
    if (user.status === 'deactivated') throw new AppError('ACCOUNT_DEACTIVATED');
    if (user.tokenVersion !== claims.tv) throw new AppError('UNAUTHORIZED');

    const session = await Session.findOne({ _id: claims.sid, user: user._id, revokedAt: null });
    if (!session || session.expiresAt <= new Date()) throw new AppError('UNAUTHORIZED');

    req.auth = { userId: user.id as string, sessionId: session.id as string, role: user.role, user };
    next();
  };
}

export function requireRole(audit: AuditService, ...roles: Role[]): RequestHandler {
  const allowed = new Set(roles);
  return async (req, _res, next) => {
    const auth = getAuth(req);
    if (allowed.has(auth.role)) {
      next();
      return;
    }
    await audit.record({
      action: 'authz.denied',
      outcome: 'denied',
      actor: { id: auth.userId, role: auth.role },
      subjectUserId: auth.userId,
      metadata: { method: req.method, path: req.baseUrl + req.path, requiredRoles: roles },
      context: requestContext(req),
    });
    next(new AppError('FORBIDDEN'));
  };
}

/**
 * CSRF defence for endpoints authenticated by the refresh cookie: the cookie is SameSite=Strict, and
 * we additionally require an allow-listed Origin plus a custom header (which forces a CORS preflight
 * for any cross-site attempt).
 */
export function requireCsrf(env: Env, audit: AuditService): RequestHandler {
  const allowed = new Set(env.APP_ORIGIN);
  return async (req, _res, next) => {
    const origin = req.headers.origin;
    const header = req.headers[CSRF_HEADER];
    if (header !== CSRF_HEADER_VALUE || !origin || !allowed.has(origin)) {
      await audit.record({
        action: 'auth.csrf.failed',
        outcome: 'denied',
        metadata: {
          path: req.baseUrl + req.path,
          originPresent: Boolean(origin),
          originAllowed: Boolean(origin && allowed.has(origin)),
          headerPresent: header === CSRF_HEADER_VALUE,
        },
        context: requestContext(req),
      });
      next(new AppError('CSRF_FAILED'));
      return;
    }
    next();
  };
}
