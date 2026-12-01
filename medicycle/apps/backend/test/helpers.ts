import { Writable } from 'node:stream';
import type { Express } from 'express';
import mongoose from 'mongoose';
import request, { type Response } from 'supertest';
import { CSRF_HEADER_VALUE, REFRESH_COOKIE_NAME, type AuthResponse, type Role } from '@medicycle/shared';
import { parseEnv, type Env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';
import type { ImageStorage, StoredImageRef } from '../src/modules/uploads/image-storage.js';
import { User } from '../src/modules/users/user.model.js';

export const TEST_ORIGIN = 'http://localhost:5173';
export const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

export const validEnvSource = {
  NODE_ENV: 'test',
  PORT: '4000',
  APP_ORIGIN: TEST_ORIGIN,
  MONGODB_URI: 'mongodb://localhost:27017/medicycle_test',
  JWT_ACCESS_SECRET: 'q8Vt2LmZ9xR4pK7wN3bY6hJ1sD5fG0aE',
  JWT_REFRESH_SECRET: 'Zp3Lw8Qn1Xr6Tb9Kd4Hv7Mc2Js5Gf0Ya',
  LOG_LEVEL: 'silent',
  BCRYPT_ROUNDS: '4',
  AUTH_RATE_LIMIT_MAX: '1000',
  AUDIT_HMAC_SECRET: 'Hk4mW9pQ2xL7vR3nT8bZ5cJ1fY6gD0sA',
} satisfies NodeJS.ProcessEnv;

export function testEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return parseEnv({ ...validEnvSource, ...overrides });
}

export const silentLogger = createLogger({ level: 'silent' });

/** In-memory stand-in for Cloudinary that records calls. */
export class FakeImageStorage implements ImageStorage {
  enabled = true;
  uploads: StoredImageRef[] = [];
  destroyed: string[] = [];
  failUploads = false;
  private counter = 0;

  upload(): Promise<StoredImageRef> {
    if (this.failUploads) return Promise.reject(new Error('cloudinary down'));
    this.counter += 1;
    const ref = { publicId: `medicycle/test/avatars/img-${this.counter}`, version: 1000 + this.counter };
    this.uploads.push(ref);
    return Promise.resolve(ref);
  }

  destroy(publicId: string): Promise<void> {
    this.destroyed.push(publicId);
    return Promise.resolve();
  }

  url(image: StoredImageRef): string {
    return `https://res.cloudinary.com/demo/image/authenticated/s--sig--/v${image.version}/${image.publicId}.webp`;
  }
}

export function buildApp(
  options: { env?: NodeJS.ProcessEnv; checkDatabase?: () => Promise<boolean>; images?: ImageStorage } = {},
): Express {
  return createApp({
    env: testEnv(options.env),
    logger: silentLogger,
    checkDatabase: options.checkDatabase ?? (() => Promise.resolve(true)),
    images: options.images ?? new FakeImageStorage(),
  });
}

/** Collects log lines written by a pino logger so tests can assert on them. */
export function captureLogs() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { stream, lines, text: () => lines.join('') };
}

// ---------------------------------------------------------------------------------------------
// Auth helpers

export const PASSWORD = 'correct horse 42';
let emailCounter = 0;

export function uniqueEmail(prefix = 'user'): string {
  emailCounter += 1;
  return `${prefix}${emailCounter}@example.test`;
}

export function refreshCookieFrom(res: Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((value) => value.startsWith(`${REFRESH_COOKIE_NAME}=`));
  const token = cookie?.split(';')[0]?.slice(REFRESH_COOKIE_NAME.length + 1);
  return token ? decodeURIComponent(token) : undefined;
}

export function setCookieHeader(res: Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((value) => value.startsWith(`${REFRESH_COOKIE_NAME}=`));
}

export interface TestSession {
  accessToken: string;
  refreshToken: string;
  user: AuthResponse['user'];
  email: string;
}

export async function registerUser(
  app: Express,
  { email = uniqueEmail(), name = 'Test User', userAgent = CHROME_UA } = {},
): Promise<TestSession> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('User-Agent', userAgent)
    .send({ name, email, password: PASSWORD })
    .expect(201);
  const body = res.body as AuthResponse;
  return { accessToken: body.accessToken, refreshToken: refreshCookieFrom(res)!, user: body.user, email };
}

export async function loginUser(app: Express, email: string, userAgent = CHROME_UA): Promise<TestSession> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('User-Agent', userAgent)
    .send({ email, password: PASSWORD })
    .expect(200);
  const body = res.body as AuthResponse;
  return { accessToken: body.accessToken, refreshToken: refreshCookieFrom(res)!, user: body.user, email };
}

export function refreshRequest(app: Express, refreshToken?: string) {
  const req = request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', TEST_ORIGIN)
    .set('X-Requested-With', CSRF_HEADER_VALUE);
  return refreshToken ? req.set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`) : req;
}

export function bearer(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}

export async function setRole(userId: string, role: Role): Promise<void> {
  await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: { role } });
}
