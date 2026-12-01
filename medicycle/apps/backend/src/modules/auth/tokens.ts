import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Role } from '@medicycle/shared';
import { AppError } from '../../lib/app-error.js';

const ISSUER = 'medicycle-api';
const AUDIENCE = 'medicycle-web';
const ALGORITHM = 'HS256';
const OBJECT_ID = /^[a-f0-9]{24}$/;

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  tv: number;
  role: Role;
}

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
}

export function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  ttlSeconds: number,
  now = new Date(),
): SignedAccessToken {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + ttlSeconds;
  const token = jwt.sign({ ...claims, iat, exp }, secret, {
    algorithm: ALGORITHM,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  return { token, expiresAt: new Date(exp * 1000) };
}

/** Verifies signature (HS256 only), issuer, audience and expiry. Any failure is UNAUTHORIZED. */
export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (
      typeof payload !== 'object' ||
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string' ||
      !OBJECT_ID.test(payload.sub) ||
      !OBJECT_ID.test(payload.sid) ||
      typeof payload.tv !== 'number' ||
      typeof payload.role !== 'string'
    ) {
      throw new Error('malformed claims');
    }
    return { sub: payload.sub, sid: payload.sid, tv: payload.tv, role: payload.role as Role };
  } catch {
    throw new AppError('UNAUTHORIZED');
  }
}

const REFRESH_TOKEN_PATTERN = /^([a-f0-9]{24})\.([A-Za-z0-9_-]{43})$/;

/** Opaque refresh token: `<sessionId>.<32 random bytes>`. Only its HMAC is stored. */
export function generateRefreshToken(sessionId: string): string {
  return `${sessionId}.${randomBytes(32).toString('base64url')}`;
}

export function parseRefreshToken(token: unknown): { sessionId: string } | null {
  if (typeof token !== 'string') return null;
  const match = REFRESH_TOKEN_PATTERN.exec(token);
  return match?.[1] ? { sessionId: match[1] } : null;
}

export function hashRefreshToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
