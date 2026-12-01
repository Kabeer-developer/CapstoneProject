import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { suspendUser } from '../src/modules/admin/admin.service.js';
import { AuditService } from '../src/modules/audit/audit.service.js';
import { Session } from '../src/modules/auth/session.model.js';
import { User } from '../src/modules/users/user.model.js';
import { useTestDatabase } from './db.js';
import {
  PASSWORD,
  bearer,
  buildApp,
  refreshRequest,
  registerUser,
  setRole,
  silentLogger,
  testEnv,
} from './helpers.js';

const audit = new AuditService(testEnv(), silentLogger);

useTestDatabase();

async function adminSession(app: Parameters<typeof registerUser>[0], role: 'ADMIN' | 'SUPERADMIN' = 'ADMIN') {
  const session = await registerUser(app);
  await setRole(session.user.id, role);
  return session;
}

describe('role checks', () => {
  it('allows ADMIN and SUPERADMIN to reach admin routes and denies everyone else', async () => {
    const app = buildApp();
    const user = await registerUser(app);
    await request(app).get('/api/v1/admin/ping').expect(401);
    const denied = await request(app)
      .get('/api/v1/admin/ping')
      .set(...bearer(user.accessToken))
      .expect(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    for (const role of ['ORG_MEMBER', 'ORG_ADMIN'] as const) {
      await setRole(user.user.id, role);
      await request(app)
        .get('/api/v1/admin/ping')
        .set(...bearer(user.accessToken))
        .expect(403);
    }
    for (const role of ['ADMIN', 'SUPERADMIN'] as const) {
      await setRole(user.user.id, role);
      const ok = await request(app)
        .get('/api/v1/admin/ping')
        .set(...bearer(user.accessToken))
        .expect(200);
      expect(ok.body).toEqual({ ok: true, role });
    }
  });
});

describe('suspend / unsuspend', () => {
  it('suspends a user: blocks API access, refresh and sign-in with a clear reason, then restores', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const target = await registerUser(app);

    const res = await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'Selling medicines' })
      .expect(200);
    expect(res.body.user.status).toBe('suspended');

    const api = await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(target.accessToken))
      .expect(403);
    expect(api.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect((await refreshRequest(app, target.refreshToken).expect(403)).body.error.code).toBe(
      'ACCOUNT_SUSPENDED',
    );
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: target.email, password: PASSWORD });
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(await Session.countDocuments({ user: target.user.id, revokedAt: null })).toBe(0);

    await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/unsuspend`)
      .set(...bearer(admin.accessToken))
      .expect(200);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: target.email, password: PASSWORD })
      .expect(200);
    // Old sessions stay revoked after unsuspension.
    await refreshRequest(app, target.refreshToken).expect(403);
  });

  it('validates input and returns 404 for unknown users', async () => {
    const app = buildApp();
    const admin = await adminSession(app);
    const target = await registerUser(app);
    await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({})
      .expect(400);
    await request(app)
      .post('/api/v1/admin/users/507f1f77bcf86cd799439011/suspend')
      .set(...bearer(admin.accessToken))
      .send({ reason: 'test reason' })
      .expect(404);
    await request(app)
      .post('/api/v1/admin/users/nope/suspend')
      .set(...bearer(admin.accessToken))
      .send({ reason: 'test reason' })
      .expect(400);
  });

  it('prevents self-suspension (self-lockout protection)', async () => {
    const app = buildApp();
    const admin = await adminSession(app, 'SUPERADMIN');
    const res = await request(app)
      .post(`/api/v1/admin/users/${admin.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'oops' })
      .expect(409);
    expect(res.body.error.message).toMatch(/your own account/);
  });

  it('only a SUPERADMIN can suspend a SUPERADMIN', async () => {
    const app = buildApp();
    const admin = await adminSession(app, 'ADMIN');
    const superadmin = await adminSession(app, 'SUPERADMIN');
    const other = await adminSession(app, 'SUPERADMIN');
    await request(app)
      .post(`/api/v1/admin/users/${superadmin.user.id}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'coup attempt' })
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/users/${superadmin.user.id}/suspend`)
      .set(...bearer(other.accessToken))
      .send({ reason: 'compromised' })
      .expect(200);
  });

  it('never leaves the platform without an active administrator, even with concurrent requests', async () => {
    const app = buildApp();
    const a = await adminSession(app, 'ADMIN');
    const b = await adminSession(app, 'ADMIN');

    // Two admins try to suspend each other at the same time.
    const results = await Promise.allSettled([
      suspendUser(a.user.id, b.user.id, 'race one', audit),
      suspendUser(b.user.id, a.user.id, 'race two', audit),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await User.countDocuments({ role: { $in: ['ADMIN', 'SUPERADMIN'] }, status: 'active' })).toBe(1);
  });

  it('re-checks the acting administrator inside the transaction', async () => {
    const app = buildApp();
    const admin = await adminSession(app, 'ADMIN');
    const other = await adminSession(app, 'ADMIN');
    await User.updateOne({ _id: other.user.id }, { $set: { status: 'suspended' } });
    // An admin who was suspended a moment ago can no longer act, even with a still-valid token.
    await expect(suspendUser(other.user.id, admin.user.id, 'x', audit)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(suspendUser(admin.user.id, admin.user.id, 'x', audit)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});
