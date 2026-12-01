import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  REFRESH_COOKIE_NAME,
  auditEventPageSchema,
  auditVerifyResultSchema,
  securityActivityPageSchema,
  type AuditAction,
} from '@medicycle/shared';
import { AuditEvent } from '../src/modules/audit/audit.model.js';
import { AuditService, GENESIS_HASH } from '../src/modules/audit/audit.service.js';
import { REDACTED, redactMetadata, stableStringify } from '../src/modules/audit/redact.js';
import { Session } from '../src/modules/auth/session.model.js';
import { useTestDatabase } from './db.js';
import {
  CHROME_UA,
  PASSWORD,
  TEST_ORIGIN,
  bearer,
  buildApp,
  loginUser,
  refreshCookieFrom,
  refreshRequest,
  registerUser,
  setRole,
  silentLogger,
  testEnv,
} from './helpers.js';

useTestDatabase();

const audit = new AuditService(testEnv(), silentLogger);

async function actions(): Promise<AuditAction[]> {
  const events = await AuditEvent.find().sort({ seq: 1 }).lean();
  return events.map((e) => e.action as AuditAction);
}

async function lastEvent(action: AuditAction) {
  return AuditEvent.findOne({ action }).sort({ seq: -1 }).lean();
}

async function adminSession(app: Parameters<typeof registerUser>[0]) {
  const admin = await registerUser(app, { name: 'Ada Admin' });
  await setRole(admin.user.id, 'ADMIN');
  return admin;
}

describe('audit events for authentication actions', () => {
  it('records register, login success, logout and logout-all with request context', async () => {
    const app = buildApp();
    const user = await registerUser(app);
    const register = await lastEvent('auth.register');
    expect(register).toMatchObject({ severity: 'INFO', outcome: 'success', actorRole: 'USER' });
    expect(String(register?.subjectUserId)).toBe(user.user.id);
    expect(register?.device).toMatchObject({ browser: 'Chrome', os: 'Windows' });
    expect(register?.requestId).toBeTruthy();
    expect(register?.ipHash).toMatch(/^[a-f0-9]{24}$/);

    const second = await loginUser(app, user.email);
    expect((await lastEvent('auth.login.success'))?.entityType).toBe('session');

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TEST_ORIGIN)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${second.refreshToken}`)
      .expect(204);
    await request(app)
      .post('/api/v1/auth/logout-all')
      .set(...bearer(user.accessToken))
      .expect(204);

    expect(await actions()).toEqual([
      'auth.register',
      'auth.login.success',
      'auth.logout',
      'auth.logout_all',
    ]);
    expect((await lastEvent('auth.logout_all'))?.metadata).toEqual({ sessionsRevoked: 1 });
  });

  it('records failures, lockout and attempts while locked, without storing the email', async () => {
    const app = buildApp({ env: { LOGIN_MAX_ATTEMPTS: '2' } });
    const { email } = await registerUser(app);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@example.test', password: 'nope 12345' });
    await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 1' });
    await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password 2' });
    await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(423);

    expect(await actions()).toEqual([
      'auth.register',
      'auth.login.failure',
      'auth.login.failure',
      'auth.login.failure',
      'auth.lockout',
      'auth.login.locked',
    ]);
    const unknown = await AuditEvent.findOne({ 'metadata.reason': 'unknown_email' }).lean();
    expect(unknown?.subjectUserId).toBeNull();
    expect(unknown?.metadata).toMatchObject({ emailRef: expect.stringMatching(/^[a-f0-9]{24}$/) });
    expect(JSON.stringify(await AuditEvent.find().lean())).not.toContain('ghost@example.test');
    expect(await lastEvent('auth.lockout')).toMatchObject({ severity: 'HIGH', outcome: 'denied' });
  });

  it('records blocked sign-in of a suspended account and refresh token reuse (CRITICAL)', async () => {
    const app = buildApp({ env: { REFRESH_REUSE_GRACE_SECONDS: '0' } });
    const user = await registerUser(app);
    const rotated = refreshCookieFrom(await refreshRequest(app, user.refreshToken).expect(200))!;
    expect(rotated).toBeTruthy();
    await refreshRequest(app, user.refreshToken).expect(401);
    expect(await lastEvent('auth.refresh.reuse_detected')).toMatchObject({
      severity: 'CRITICAL',
      entityType: 'session',
    });

    await mongoose.connection
      .collection('users')
      .updateOne({ email: user.email }, { $set: { status: 'suspended' } });
    await request(app).post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD }).expect(403);
    expect((await lastEvent('auth.login.blocked'))?.metadata).toEqual({ status: 'suspended' });
  });

  it('records password changes (success and failure), session revocation and deactivation', async () => {
    const app = buildApp();
    const user = await registerUser(app);
    const phone = await loginUser(app, user.email);
    const phoneSession = await Session.findOne({}).sort({ createdAt: -1 });

    await request(app)
      .delete(`/api/v1/auth/sessions/${phoneSession!.id as string}`)
      .set(...bearer(user.accessToken))
      .expect(204);
    await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(user.accessToken))
      .send({ currentPassword: 'wrong password 9', newPassword: 'brand new secret 7' })
      .expect(400);
    const changed = await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(user.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'brand new secret 7' })
      .expect(200);
    await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(changed.body.accessToken as string))
      .send({ password: 'brand new secret 7', confirmation: 'DEACTIVATE' })
      .expect(204);

    const events = await AuditEvent.find({
      action: { $in: ['auth.password.changed', 'auth.session.revoked'] },
    })
      .sort({ seq: 1 })
      .lean();
    expect(events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.session.revoked', 'success'],
      ['auth.password.changed', 'failure'],
      ['auth.password.changed', 'success'],
    ]);
    expect(await lastEvent('account.deactivated')).toMatchObject({ severity: 'WARNING', outcome: 'success' });
    void phone;
  });

  it('records authorization denials, IDOR attempts and CSRF failures', async () => {
    const app = buildApp();
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    await request(app)
      .get('/api/v1/admin/ping')
      .set(...bearer(alice.accessToken))
      .expect(403);
    const denied = await lastEvent('authz.denied');
    expect(denied).toMatchObject({ outcome: 'denied', actorRole: 'USER' });
    expect(denied?.metadata).toMatchObject({ method: 'GET', path: '/api/v1/admin/ping' });

    const bobSession = await Session.findOne({ user: bob.user.id });
    await request(app)
      .delete(`/api/v1/auth/sessions/${bobSession!.id as string}`)
      .set(...bearer(alice.accessToken))
      .expect(404);
    const idor = await lastEvent('authz.idor_blocked');
    expect(idor).toMatchObject({ severity: 'HIGH', entityId: bobSession!.id as string });
    expect(String(idor?.actorUserId)).toBe(alice.user.id);
    expect(String(idor?.subjectUserId)).toBe(bob.user.id);

    await request(app).post('/api/v1/auth/refresh').set('Origin', TEST_ORIGIN).expect(403);
    expect((await lastEvent('auth.csrf.failed'))?.metadata).toMatchObject({
      path: '/api/v1/auth/refresh',
      originAllowed: true,
      headerPresent: false,
    });
  });

  it('records admin suspension, refusals and unsuspension', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const target = await registerUser(app);
    await request(app)
      .post(`/api/v1/admin/users/${admin.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'oops' })
      .expect(409);
    await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'Reselling donated medicine' })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/unsuspend`)
      .set(...bearer(admin.accessToken))
      .expect(200);

    const suspended = await AuditEvent.find({ action: 'admin.user.suspended' }).sort({ seq: 1 }).lean();
    expect(suspended.map((e) => [e.outcome, e.metadata])).toEqual([
      ['denied', { reason: 'self_suspension' }],
      ['success', { reason: 'Reselling donated medicine' }],
    ]);
    expect(suspended[1]).toMatchObject({ severity: 'HIGH', actorRole: 'ADMIN' });
    expect(await lastEvent('admin.user.unsuspended')).toBeTruthy();
  });
});

describe('secret redaction', () => {
  it('never stores passwords, tokens or cookies in any event', async () => {
    const app = buildApp();
    const user = await registerUser(app);
    await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'wrong password 1' });
    const login = await loginUser(app, user.email);
    await refreshRequest(app, login.refreshToken).expect(200);
    await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(login.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'brand new secret 7' })
      .expect(200);

    const everything = JSON.stringify(await AuditEvent.find().lean());
    for (const secret of [
      PASSWORD,
      'wrong password 1',
      'brand new secret 7',
      user.accessToken,
      user.refreshToken,
    ]) {
      expect(everything).not.toContain(secret);
    }
    expect(everything).not.toMatch(/"ip":|127\.0\.0\.1|::ffff/);
  });

  it('redacts sensitive keys and token-looking values and bounds the size', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
    expect(
      redactMetadata({
        password: 'x',
        newPassword: 'y',
        refreshToken: 'z',
        nested: { apiKey: 'k', authorization: 'Bearer q', fine: 'ok', deep: { deeper: { deepest: 1 } } },
        note: jwt,
        long: 'a'.repeat(500),
        $where: 'evil',
      }),
    ).toEqual({
      password: REDACTED,
      newPassword: REDACTED,
      refreshToken: REDACTED,
      nested: { apiKey: REDACTED, authorization: REDACTED, fine: 'ok', deep: { deeper: '[truncated]' } },
      note: REDACTED,
      long: `${'a'.repeat(200)}…`,
    });
    const huge = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'v'.repeat(199)]));
    expect(redactMetadata(huge)).toEqual({ truncated: true });
  });

  it('serializes objects canonically for hashing', () => {
    expect(stableStringify({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });
});

describe('hash chain', () => {
  it('links every event to the previous one and verifies cleanly', async () => {
    for (let i = 0; i < 5; i += 1) await audit.append({ action: 'auth.login.success', metadata: { i } });
    const events = await AuditEvent.find().sort({ seq: 1 }).lean();
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(events[0]!.prevHash).toBe(GENESIS_HASH);
    for (let i = 1; i < events.length; i += 1) expect(events[i]!.prevHash).toBe(events[i - 1]!.hash);
    expect(await audit.verify()).toMatchObject({ ok: true, checked: 5, headSeq: 5, brokenAtSeq: null });
  });

  it('keeps a single unbroken chain under concurrent writers', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => audit.append({ action: 'auth.logout', metadata: { i } })),
    );
    const seqs = (await AuditEvent.find().sort({ seq: 1 }).lean()).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect((await audit.verify()).ok).toBe(true);
  });

  it('detects edited, deleted and forged events', async () => {
    for (let i = 0; i < 4; i += 1) await audit.append({ action: 'auth.login.success', metadata: { i } });
    const raw = mongoose.connection.collection('auditevents');

    await raw.updateOne({ seq: 2 }, { $set: { 'metadata.i': 99 } });
    expect(await audit.verify()).toMatchObject({ ok: false, brokenAtSeq: 2, reason: 'Event 2 was modified' });
    await raw.updateOne({ seq: 2 }, { $set: { 'metadata.i': 1 } });
    expect((await audit.verify()).ok).toBe(true);

    await raw.updateOne({ seq: 3 }, { $set: { severity: 'INFO', action: 'auth.logout' } });
    expect(await audit.verify()).toMatchObject({ ok: false, brokenAtSeq: 3 });
    await raw.updateOne({ seq: 3 }, { $set: { action: 'auth.login.success' } });

    const third = await raw.findOne({ seq: 3 });
    await raw.deleteOne({ seq: 3 });
    expect(await audit.verify()).toMatchObject({ ok: false, brokenAtSeq: 3, reason: 'Event 3 is missing' });

    // Re-inserting with a recomputed plain SHA-256 is still caught: hashes are keyed with a secret.
    const { createHash } = await import('node:crypto');
    await raw.insertOne({
      ...third,
      metadata: { i: 42 },
      hash: createHash('sha256').update('forged').digest('hex'),
    });
    expect(await audit.verify()).toMatchObject({ ok: false, brokenAtSeq: 3 });
  });

  it('refuses updates and deletes through the application layer', async () => {
    const event = await audit.append({ action: 'auth.logout' });
    await expect(
      AuditEvent.updateOne({ _id: event._id }, { $set: { action: 'auth.login.success' } }),
    ).rejects.toThrow(/append-only/);
    await expect(AuditEvent.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(AuditEvent.findOneAndDelete({ _id: event._id })).rejects.toThrow(/append-only/);
    const doc = await AuditEvent.findById(event._id);
    doc!.action = 'auth.register';
    await expect(doc!.save()).rejects.toThrow(/append-only/);
    expect((await audit.verify()).ok).toBe(true);
  });

  it('never lets an audit write failure break the user action', async () => {
    const broken = new AuditService(testEnv(), silentLogger);
    // An invalid action fails schema validation inside append(); record() swallows and logs it.
    await expect(broken.record({ action: 'not.a.real.action' as AuditAction })).resolves.toBeUndefined();
  });
});

describe('admin audit API', () => {
  it('denies anonymous users and non-admins', async () => {
    const app = buildApp();
    const user = await registerUser(app);
    await request(app).get('/api/v1/admin/audit-events').expect(401);
    await request(app)
      .get('/api/v1/admin/audit-events')
      .set(...bearer(user.accessToken))
      .expect(403);
    await request(app)
      .post('/api/v1/admin/audit-events/verify')
      .set(...bearer(user.accessToken))
      .expect(403);
  });

  it('lists newest first with cursor pagination and no overlap', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    for (let i = 0; i < 30; i += 1) await audit.append({ action: 'auth.logout', metadata: { i } });

    const seen: number[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await request(app)
        .get('/api/v1/admin/audit-events')
        .query({ limit: 12, ...(cursor ? { cursor } : {}) })
        .set(...bearer(admin.accessToken))
        .expect(200);
      const page = auditEventPageSchema.parse(res.body);
      seen.push(...page.events.map((e) => e.seq));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(31); // 30 appended + the admin's registration
  });

  it('filters by user email, action, severity list, entity and date range', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const alice = await registerUser(app, { name: 'Alice Doe' });
    await request(app).post('/api/v1/auth/login').send({ email: alice.email, password: 'wrong password 1' });
    await request(app)
      .get('/api/v1/admin/ping')
      .set(...bearer(alice.accessToken))
      .expect(403);

    const get = async (query: Record<string, unknown>) =>
      auditEventPageSchema.parse(
        (
          await request(app)
            .get('/api/v1/admin/audit-events')
            .query(query)
            .set(...bearer(admin.accessToken))
            .expect(200)
        ).body,
      ).events;

    const byUser = await get({ user: alice.email.toUpperCase() });
    expect(byUser.map((e) => e.action).sort()).toEqual([
      'auth.login.failure',
      'auth.register',
      'authz.denied',
    ]);
    expect(byUser.find((e) => e.action === 'auth.register')?.actor).toMatchObject({
      name: 'Alice Doe',
      email: alice.email,
    });
    expect(await get({ user: 'nobody@example.test' })).toEqual([]);

    expect((await get({ action: 'authz.denied' })).map((e) => e.action)).toEqual(['authz.denied']);
    expect(
      (await get({ severity: ['WARNING', 'HIGH'] })).every((e) => ['WARNING', 'HIGH'].includes(e.severity)),
    ).toBe(true);
    expect((await get({ severity: 'INFO' })).every((e) => e.severity === 'INFO')).toBe(true);
    expect((await get({ entityType: 'session' })).length).toBe(2);

    const today = new Date().toISOString().slice(0, 10);
    expect((await get({ from: today, to: today })).length).toBeGreaterThanOrEqual(4);
    expect(await get({ to: '2000-01-01' })).toEqual([]);

    await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ severity: 'SEVERE' })
      .set(...bearer(admin.accessToken))
      .expect(400);
    await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ cursor: '{"$gt":0}' })
      .set(...bearer(admin.accessToken))
      .expect(400);
    await request(app)
      .get('/api/v1/admin/audit-events')
      .query({ sort: 'x' })
      .set(...bearer(admin.accessToken))
      .expect(400);
  });

  it('returns one event in full and 404 for unknown ids', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const event = await audit.append({ action: 'auth.logout', metadata: { note: 'hello' } });
    const res = await request(app)
      .get(`/api/v1/admin/audit-events/${event._id.toHexString()}`)
      .set(...bearer(admin.accessToken))
      .expect(200);
    expect(res.body.event).toMatchObject({ action: 'auth.logout', metadata: { note: 'hello' } });
    await request(app)
      .get('/api/v1/admin/audit-events/507f1f77bcf86cd799439011')
      .set(...bearer(admin.accessToken))
      .expect(404);
  });

  it('verifies the chain over HTTP and records the verification', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const ok = auditVerifyResultSchema.parse(
      (
        await request(app)
          .post('/api/v1/admin/audit-events/verify')
          .set(...bearer(admin.accessToken))
          .expect(200)
      ).body,
    );
    expect(ok).toMatchObject({ ok: true, brokenAtSeq: null });
    expect(await lastEvent('audit.chain.verified')).toBeTruthy();

    await mongoose.connection
      .collection('auditevents')
      .updateOne({ seq: 1 }, { $set: { outcome: 'failure' } });
    const broken = await request(app)
      .post('/api/v1/admin/audit-events/verify')
      .set(...bearer(admin.accessToken))
      .expect(200);
    expect(broken.body).toMatchObject({ ok: false, brokenAtSeq: 1 });
    expect(await lastEvent('audit.chain.broken')).toMatchObject({ severity: 'CRITICAL' });
  });
});

describe('GET /users/me/security-activity', () => {
  it("shows only the user's own security events with minimal fields", async () => {
    const app = buildApp();
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    await request(app).post('/api/v1/auth/login').send({ email: alice.email, password: 'wrong password 1' });
    await loginUser(app, alice.email);
    await request(app)
      .get('/api/v1/admin/ping')
      .set(...bearer(alice.accessToken))
      .expect(403);
    await loginUser(app, bob.email);

    const res = await request(app)
      .get('/api/v1/users/me/security-activity')
      .set(...bearer(alice.accessToken))
      .expect(200);
    const page = securityActivityPageSchema.parse(res.body);
    expect(page.events.map((e) => e.action)).toEqual([
      'auth.login.success',
      'auth.login.failure',
      'auth.register',
    ]);
    expect(page.events[0]).toMatchObject({ device: { browser: 'Chrome' }, byAdministrator: false });
    expect(JSON.stringify(res.body)).not.toMatch(/ipHash|metadata|hash|requestId|actor/);
    expect(JSON.stringify(res.body)).not.toContain(bob.user.id);
  });

  it('marks actions taken by an administrator and paginates', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const user = await registerUser(app);
    await request(app)
      .post(`/api/v1/admin/users/${user.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'test reason' })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/users/${user.user.id}/unsuspend`)
      .set(...bearer(admin.accessToken))
      .expect(200);
    const fresh = await loginUser(app, user.email, CHROME_UA);

    const first = await request(app)
      .get('/api/v1/users/me/security-activity')
      .query({ limit: 2 })
      .set(...bearer(fresh.accessToken))
      .expect(200);
    expect(first.body.events.map((e: { action: string }) => e.action)).toEqual([
      'auth.login.success',
      'admin.user.unsuspended',
    ]);
    expect(first.body.events[1].byAdministrator).toBe(true);
    const second = await request(app)
      .get('/api/v1/users/me/security-activity')
      .query({ limit: 2, cursor: first.body.nextCursor as string })
      .set(...bearer(fresh.accessToken))
      .expect(200);
    expect(second.body.events.map((e: { action: string }) => e.action)).toEqual([
      'admin.user.suspended',
      'auth.register',
    ]);
    expect(JSON.stringify(second.body)).not.toContain('test reason');
  });
});
