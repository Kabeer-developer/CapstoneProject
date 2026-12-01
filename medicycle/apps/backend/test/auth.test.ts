import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { authResponseSchema, REFRESH_COOKIE_NAME } from '@medicycle/shared';
import { parseUserAgent } from '../src/modules/auth/device.js';
import { Session } from '../src/modules/auth/session.model.js';
import { generateRefreshToken, signAccessToken } from '../src/modules/auth/tokens.js';
import { User } from '../src/modules/users/user.model.js';
import { useTestDatabase } from './db.js';
import {
  CHROME_UA,
  IPHONE_UA,
  PASSWORD,
  TEST_ORIGIN,
  bearer,
  buildApp,
  loginUser,
  refreshCookieFrom,
  refreshRequest,
  registerUser,
  setCookieHeader,
  uniqueEmail,
  validEnvSource,
} from './helpers.js';

useTestDatabase();

describe('POST /auth/register', () => {
  it('creates an active USER, returns an access token and sets a hardened refresh cookie', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('User-Agent', CHROME_UA)
      .send({ name: '  Asha Rao ', email: '  Asha@Example.TEST ', password: PASSWORD })
      .expect(201);

    const body = authResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({
      name: 'Asha Rao',
      email: 'asha@example.test',
      role: 'USER',
      status: 'active',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenVersion|failedLoginCount/);

    const cookie = setCookieHeader(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).not.toMatch(/Secure/); // secure only in production / COOKIE_SECURE

    const stored = await User.findOne({ email: 'asha@example.test' }).select('+passwordHash');
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored?.passwordHash).not.toContain(PASSWORD);
    expect(await Session.countDocuments({ user: stored!._id })).toBe(1);
  });

  it('marks the refresh cookie Secure in production', async () => {
    const app = buildApp({ env: { COOKIE_SECURE: 'true' } });
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Asha', email: uniqueEmail(), password: PASSWORD })
      .expect(201);
    expect(setCookieHeader(res)).toMatch(/Secure/);
  });

  it('rejects a duplicate email (case-insensitive) with a field error', async () => {
    const app = buildApp();
    await registerUser(app, { email: 'dup@example.test' });
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Other', email: 'DUP@example.test', password: PASSWORD })
      .expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details).toEqual([
      { path: 'email', message: expect.stringMatching(/already exists/) },
    ]);
  });

  it('never lets a client self-assign a privileged role or status', async () => {
    const app = buildApp();
    for (const extra of [{ role: 'SUPERADMIN' }, { role: 'ADMIN' }, { status: 'active', tokenVersion: 5 }]) {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({ name: 'Mallory', email: uniqueEmail('mallory'), password: PASSWORD, ...extra })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await User.countDocuments({ role: { $ne: 'USER' } })).toBe(0);
  });

  it('validates fields', async () => {
    const res = await request(buildApp())
      .post('/api/v1/auth/register')
      .send({ name: 'A', email: 'not-an-email', password: 'short' })
      .expect(400);
    const paths = new Set(res.body.error.details.map((d: { path: string }) => d.path));
    expect([...paths].sort()).toEqual(['email', 'name', 'password']);
  });
});

describe('POST /auth/login', () => {
  it('signs in with correct credentials and records the device', async () => {
    const app = buildApp();
    const { email } = await registerUser(app);
    const session = await loginUser(app, email, IPHONE_UA);
    expect(session.refreshToken).toBeTruthy();
    const sessions = await Session.find({}).sort({ createdAt: 1 });
    expect(sessions).toHaveLength(2);
    expect(sessions[1]).toMatchObject({ browser: 'Safari', os: 'iOS', deviceType: 'mobile' });
  });

  it('returns the same INVALID_CREDENTIALS error for a wrong password and an unknown email', async () => {
    const app = buildApp();
    const { email } = await registerUser(app);
    const wrong = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong password 1' })
      .expect(401);
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.test', password: 'wrong password 1' })
      .expect(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: wrong.body.error.message,
    });
    expect(setCookieHeader(wrong)).toBeUndefined();
  });

  it('locks the account after repeated failures, rejects even the right password, then unlocks', async () => {
    const app = buildApp({ env: { LOGIN_MAX_ATTEMPTS: '3', LOCKOUT_MINUTES: '15' } });
    const { email } = await registerUser(app);
    for (let i = 0; i < 2; i += 1) {
      await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 1' }).expect(401);
    }
    const third = await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 1' });
    expect(third.status).toBe(401);

    const locked = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(locked.body.error.message).toMatch(/Try again in 15 minutes/);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(800);

    // Simulate the lockout window passing.
    await User.updateOne({ email }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
    await loginUser(app, email);
    const user = await User.findOne({ email });
    expect(user).toMatchObject({ failedLoginCount: 0, lockUntil: null });
  });

  it('resets the failure counter after a successful sign-in', async () => {
    const app = buildApp({ env: { LOGIN_MAX_ATTEMPTS: '3' } });
    const { email } = await registerUser(app);
    for (let round = 0; round < 3; round += 1) {
      await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 1' }).expect(401);
      await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 1' }).expect(401);
      await loginUser(app, email);
    }
  });

  it('rejects suspended and deactivated users with a clear message (only after the right password)', async () => {
    const app = buildApp();
    const { email } = await registerUser(app);

    await User.updateOne({ email }, { $set: { status: 'suspended' } });
    const wrongPw = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong password 1' });
    expect(wrongPw.body.error.code).toBe('INVALID_CREDENTIALS');
    const suspended = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(403);
    expect(suspended.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await User.updateOne({ email }, { $set: { status: 'deactivated' } });
    const deactivated = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(403);
    expect(deactivated.body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('applies the auth-specific rate limit', async () => {
    const app = buildApp({ env: { AUTH_RATE_LIMIT_MAX: '2' } });
    const attempt = () =>
      request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.test', password: 'whatever 1' });
    await attempt().expect(401);
    await attempt().expect(401);
    const limited = await attempt().expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('access tokens and authenticate()', () => {
  it('accepts a valid token and rejects missing, malformed, wrong-secret, wrong-algorithm and expired tokens', async () => {
    const app = buildApp();
    const { accessToken, user } = await registerUser(app);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(200);

    await request(app).get('/api/v1/users/me').expect(401);
    await request(app).get('/api/v1/users/me').set('Authorization', 'Basic abc').expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer('not.a.jwt'))
      .expect(401);

    const session = await Session.findOne({});
    const claims = { sub: user.id, sid: session!.id as string, tv: 0, role: 'USER' as const };
    const wrongSecret = signAccessToken(claims, 'another-secret-that-is-long-enough-123', 900).token;
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(wrongSecret))
      .expect(401);

    const hs512 = jwt.sign(claims, validEnvSource.JWT_ACCESS_SECRET, {
      algorithm: 'HS512',
      issuer: 'medicycle-api',
      audience: 'medicycle-web',
      expiresIn: 900,
    });
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(hs512))
      .expect(401);

    const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(
      JSON.stringify({ ...claims, iss: 'medicycle-api', aud: 'medicycle-web', exp: Date.now() / 1000 + 900 }),
    ).toString('base64url')}.`;
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(unsigned))
      .expect(401);

    const expired = signAccessToken(
      claims,
      validEnvSource.JWT_ACCESS_SECRET,
      60,
      new Date(Date.now() - 3600_000),
    );
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(expired.token))
      .expect(401);
  });

  it('rejects tokens whose session was revoked', async () => {
    const app = buildApp();
    const { accessToken } = await registerUser(app);
    await Session.updateMany({}, { $set: { revokedAt: new Date(), revokedReason: 'logout' } });
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(401);
  });

  it('uses the role from the database, not from the token', async () => {
    const app = buildApp();
    const { user } = await registerUser(app);
    const session = await Session.findOne({});
    const forged = signAccessToken(
      { sub: user.id, sid: session!.id as string, tv: 0, role: 'SUPERADMIN' },
      validEnvSource.JWT_ACCESS_SECRET,
      900,
    );
    await request(app)
      .get('/api/v1/admin/ping')
      .set(...bearer(forged.token))
      .expect(403);
  });
});

describe('POST /auth/refresh', () => {
  it('rotates the refresh token and issues a new access token', async () => {
    const app = buildApp();
    const first = await registerUser(app);
    const res = await refreshRequest(app, first.refreshToken).expect(200);
    const body = authResponseSchema.parse(res.body);
    const rotated = refreshCookieFrom(res)!;
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(first.refreshToken);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(body.accessToken))
      .expect(200);

    // The new token keeps working.
    await refreshRequest(app, rotated).expect(200);
  });

  it('tolerates a concurrent refresh with the just-rotated token (multi-tab race) without rotating again', async () => {
    const app = buildApp();
    const { refreshToken } = await registerUser(app);
    const winner = await refreshRequest(app, refreshToken).expect(200);
    const racer = await refreshRequest(app, refreshToken).expect(200);
    expect(racer.body.accessToken).toBeTruthy();
    expect(setCookieHeader(racer)).toBeUndefined();
    await refreshRequest(app, refreshCookieFrom(winner)).expect(200);
  });

  it('treats a replayed old token as theft and revokes the whole session family', async () => {
    const app = buildApp({ env: { REFRESH_REUSE_GRACE_SECONDS: '0' } });
    const { refreshToken: original } = await registerUser(app);
    const second = refreshCookieFrom(await refreshRequest(app, original).expect(200))!;
    const third = refreshCookieFrom(await refreshRequest(app, second).expect(200))!;

    const replay = await refreshRequest(app, original).expect(401);
    expect(replay.body.error.code).toBe('SESSION_EXPIRED');
    expect(setCookieHeader(replay)).toMatch(/Expires=Thu, 01 Jan 1970/);

    const session = await Session.findOne({});
    expect(session).toMatchObject({ revokedReason: 'refresh_token_reuse' });
    // Even the legitimate latest token is now dead, so a thief cannot keep the session alive.
    await refreshRequest(app, third).expect(401);
  });

  it('rejects the previous token once the grace window has passed', async () => {
    const app = buildApp({ env: { REFRESH_REUSE_GRACE_SECONDS: '5' } });
    const { refreshToken } = await registerUser(app);
    await refreshRequest(app, refreshToken).expect(200);
    await Session.updateOne({}, { $set: { previousRotatedAt: new Date(Date.now() - 60_000) } });
    await refreshRequest(app, refreshToken).expect(401);
    expect(await Session.findOne({})).toMatchObject({ revokedReason: 'refresh_token_reuse' });
  });

  it('rejects missing, malformed, forged and expired refresh tokens', async () => {
    const app = buildApp();
    await registerUser(app);
    await refreshRequest(app).expect(401);
    await refreshRequest(app, 'garbage').expect(401);
    const session = await Session.findOne({});
    await refreshRequest(app, generateRefreshToken(session!.id as string)).expect(401);
    expect(await Session.findOne({})).toMatchObject({ revokedAt: null }); // guessing does not revoke
    await refreshRequest(app, generateRefreshToken(new mongoose.Types.ObjectId().toHexString())).expect(401);

    const { refreshToken } = await registerUser(app);
    await Session.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await refreshRequest(app, refreshToken).expect(401);
  });

  it('requires an allow-listed Origin and the X-Requested-With header (CSRF)', async () => {
    const app = buildApp();
    const { refreshToken } = await registerUser(app);
    const cookie = `${REFRESH_COOKIE_NAME}=${refreshToken}`;

    const noHeader = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .expect(403);
    expect(noHeader.body.error.code).toBe('CSRF_FAILED');

    await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', cookie)
      .expect(403);

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', cookie)
      .expect(403);

    await refreshRequest(app, refreshToken).expect(200);
  });

  it('tells suspended and deactivated users why their session ended', async () => {
    const app = buildApp();
    const { refreshToken, email } = await registerUser(app);
    await User.updateOne({ email }, { $set: { status: 'suspended' } });
    const res = await refreshRequest(app, refreshToken).expect(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    // Sessions are revoked, and the reason is remembered for the token holder.
    const again = await refreshRequest(app, refreshToken).expect(403);
    expect(again.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('logout, logout-all and sessions', () => {
  it('logout revokes the current session and clears the cookie; repeating it is harmless', async () => {
    const app = buildApp();
    const { refreshToken, accessToken } = await registerUser(app);
    const logout = () =>
      request(app)
        .post('/api/v1/auth/logout')
        .set('Origin', TEST_ORIGIN)
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    const res = await logout().expect(204);
    expect(setCookieHeader(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    await logout().expect(204);
    await refreshRequest(app, refreshToken).expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(401);
  });

  it('logout-all revokes every session and invalidates every access token', async () => {
    const app = buildApp();
    const a = await registerUser(app);
    const b = await loginUser(app, a.email, IPHONE_UA);
    await request(app)
      .post('/api/v1/auth/logout-all')
      .set(...bearer(a.accessToken))
      .expect(204);
    for (const session of [a, b]) {
      await request(app)
        .get('/api/v1/users/me')
        .set(...bearer(session.accessToken))
        .expect(401);
      await refreshRequest(app, session.refreshToken).expect(401);
    }
    await request(app).post('/api/v1/auth/logout-all').expect(401);
  });

  it('lists active sessions with the current one flagged and lets the user revoke another', async () => {
    const app = buildApp();
    const desktop = await registerUser(app);
    const phone = await loginUser(app, desktop.email, IPHONE_UA);

    const list = await request(app)
      .get('/api/v1/auth/sessions')
      .set(...bearer(desktop.accessToken))
      .expect(200);
    expect(list.body.sessions).toHaveLength(2);
    const current = list.body.sessions.find((s: { current: boolean }) => s.current);
    const other = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect(current).toMatchObject({ browser: 'Chrome', os: 'Windows', deviceType: 'desktop' });
    expect(other).toMatchObject({ browser: 'Safari', os: 'iOS', deviceType: 'mobile' });
    expect(JSON.stringify(list.body)).not.toMatch(/TokenHash/);

    await request(app)
      .delete(`/api/v1/auth/sessions/${other.id}`)
      .set(...bearer(desktop.accessToken))
      .expect(204);
    await refreshRequest(app, phone.refreshToken).expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(phone.accessToken))
      .expect(401);
    const after = await request(app)
      .get('/api/v1/auth/sessions')
      .set(...bearer(desktop.accessToken))
      .expect(200);
    expect(after.body.sessions).toHaveLength(1);
  });

  it("cannot revoke another user's session (IDOR) and validates ids", async () => {
    const app = buildApp();
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const bobSession = await Session.findOne({ user: bob.user.id });
    const res = await request(app)
      .delete(`/api/v1/auth/sessions/${bobSession!.id as string}`)
      .set(...bearer(alice.accessToken))
      .expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(await Session.findById(bobSession!._id)).toMatchObject({ revokedAt: null });
    await request(app)
      .delete('/api/v1/auth/sessions/not-an-id')
      .set(...bearer(alice.accessToken))
      .expect(400);
  });
});

describe('device parsing', () => {
  it.each([
    [CHROME_UA, { browser: 'Chrome', os: 'Windows', deviceType: 'desktop' }],
    [IPHONE_UA, { browser: 'Safari', os: 'iOS', deviceType: 'mobile' }],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
      { browser: 'Chrome', os: 'Android', deviceType: 'mobile' },
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      { browser: 'Safari', os: 'macOS', deviceType: 'desktop' },
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      { browser: 'Edge', os: 'Windows', deviceType: 'desktop' },
    ],
    [undefined, { browser: 'Unknown browser', os: 'Unknown OS', deviceType: 'unknown' }],
  ])('parses %s', (ua, expected) => {
    expect(parseUserAgent(ua)).toEqual(expected);
  });
});
