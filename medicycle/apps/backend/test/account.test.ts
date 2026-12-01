import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { authResponseSchema, publicUserSchema } from '@medicycle/shared';
import { Session } from '../src/modules/auth/session.model.js';
import { DisabledImageStorage } from '../src/modules/uploads/image-storage.js';
import { User } from '../src/modules/users/user.model.js';
import { useTestDatabase } from './db.js';
import {
  FakeImageStorage,
  IPHONE_UA,
  PASSWORD,
  bearer,
  buildApp,
  loginUser,
  refreshRequest,
  registerUser,
  setCookieHeader,
  setRole,
} from './helpers.js';

useTestDatabase();

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('GET/PATCH /users/me', () => {
  it('returns and updates the signed-in profile', async () => {
    const app = buildApp();
    const { accessToken, email } = await registerUser(app, { name: 'Asha Rao' });
    const me = await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(200);
    expect(publicUserSchema.parse(me.body.user)).toMatchObject({
      name: 'Asha Rao',
      email,
      phone: null,
      area: null,
    });

    const res = await request(app)
      .patch('/api/v1/users/me')
      .set(...bearer(accessToken))
      .send({ name: 'Asha R.', phone: '+91 98765 43210', area: 'Koramangala, Bengaluru' })
      .expect(200);
    expect(res.body.user).toMatchObject({
      name: 'Asha R.',
      phone: '+91 98765 43210',
      area: 'Koramangala, Bengaluru',
    });

    const cleared = await request(app)
      .patch('/api/v1/users/me')
      .set(...bearer(accessToken))
      .send({ phone: null })
      .expect(200);
    expect(cleared.body.user.phone).toBeNull();
  });

  it('rejects mass assignment of email, role, status and internal fields', async () => {
    const app = buildApp();
    const { accessToken, email } = await registerUser(app);
    for (const body of [
      { role: 'ADMIN' },
      { status: 'active' },
      { email: 'new@example.test' },
      { tokenVersion: 9 },
      { name: 'Ok Name', role: 'SUPERADMIN' },
    ]) {
      await request(app)
        .patch('/api/v1/users/me')
        .set(...bearer(accessToken))
        .send(body)
        .expect(400);
    }
    expect(await User.findOne({ email })).toMatchObject({ role: 'USER', tokenVersion: 0, name: 'Test User' });
  });

  it("only ever touches the caller's own profile", async () => {
    const app = buildApp();
    const alice = await registerUser(app, { name: 'Alice Doe' });
    const bob = await registerUser(app, { name: 'Bob Doe' });
    await request(app)
      .patch('/api/v1/users/me')
      .set(...bearer(bob.accessToken))
      .send({ name: 'Bobby' })
      .expect(200);
    expect(await User.findById(alice.user.id)).toMatchObject({ name: 'Alice Doe' });
    // There is no id-addressed profile route to tamper with.
    await request(app)
      .patch(`/api/v1/users/${alice.user.id}`)
      .set(...bearer(bob.accessToken))
      .send({ name: 'Hacked' })
      .expect(404);
  });
});

describe('POST /users/me/password', () => {
  it('changes the password, keeps this session, and signs out every other session', async () => {
    const app = buildApp();
    const desktop = await registerUser(app);
    const phone = await loginUser(app, desktop.email, IPHONE_UA);

    const res = await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(desktop.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'brand new secret 7' })
      .expect(200);
    const fresh = authResponseSchema.parse(res.body);

    // Old access tokens (both devices) stop working; the returned token works.
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(desktop.accessToken))
      .expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(phone.accessToken))
      .expect(401);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(fresh.accessToken))
      .expect(200);

    // The other device cannot refresh; this device still can.
    await refreshRequest(app, phone.refreshToken).expect(401);
    await refreshRequest(app, desktop.refreshToken).expect(200);
    expect(await Session.findOne({ revokedReason: 'password_changed' })).toBeTruthy();

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: desktop.email, password: PASSWORD })
      .expect(401);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: desktop.email, password: 'brand new secret 7' })
      .expect(200);
  });

  it('requires the correct current password and a valid, different new password', async () => {
    const app = buildApp();
    const { accessToken } = await registerUser(app);
    const wrong = await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(accessToken))
      .send({ currentPassword: 'not my password 1', newPassword: 'brand new secret 7' })
      .expect(400);
    expect(wrong.body.error.details).toEqual([
      { path: 'currentPassword', message: 'Current password is incorrect' },
    ]);

    await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(accessToken))
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD })
      .expect(400);
    await request(app)
      .post('/api/v1/users/me/password')
      .set(...bearer(accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'short' })
      .expect(400);
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(200);
  });
});

describe('POST /users/me/deactivate', () => {
  it('deactivates the account, ends every session and blocks sign-in', async () => {
    const app = buildApp();
    const { accessToken, refreshToken, email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(accessToken))
      .send({ password: PASSWORD, confirmation: 'DEACTIVATE' })
      .expect(204);
    expect(setCookieHeader(res)).toMatch(/Expires=Thu, 01 Jan 1970/);

    const after = await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(403);
    expect(after.body.error.code).toBe('ACCOUNT_DEACTIVATED');
    const refreshed = await refreshRequest(app, refreshToken).expect(403);
    expect(refreshed.body.error.code).toBe('ACCOUNT_DEACTIVATED');
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('requires the password and the confirmation word', async () => {
    const app = buildApp();
    const { accessToken } = await registerUser(app);
    await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(accessToken))
      .send({ password: PASSWORD, confirmation: 'yes' })
      .expect(400);
    const wrong = await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(accessToken))
      .send({ password: 'wrong password 1', confirmation: 'DEACTIVATE' })
      .expect(400);
    expect(wrong.body.error.details[0].path).toBe('password');
    await request(app)
      .get('/api/v1/users/me')
      .set(...bearer(accessToken))
      .expect(200);
  });

  it('stops the last active administrator from deactivating themselves', async () => {
    const app = buildApp();
    const admin = await registerUser(app);
    await setRole(admin.user.id, 'SUPERADMIN');
    const res = await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(admin.accessToken))
      .send({ password: PASSWORD, confirmation: 'DEACTIVATE' })
      .expect(409);
    expect(res.body.error.message).toMatch(/last active administrator/);

    const second = await registerUser(app);
    await setRole(second.user.id, 'ADMIN');
    await request(app)
      .post('/api/v1/users/me/deactivate')
      .set(...bearer(admin.accessToken))
      .send({ password: PASSWORD, confirmation: 'DEACTIVATE' })
      .expect(204);
  });
});

describe('PUT/DELETE /users/me/avatar', () => {
  it('uploads to image storage, returns a signed Cloudinary URL and deletes the replaced image', async () => {
    const images = new FakeImageStorage();
    const app = buildApp({ images });
    const { accessToken } = await registerUser(app);

    const first = await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', PNG_1X1, { filename: 'me.png', contentType: 'image/png' })
      .expect(200);
    expect(first.body.user.avatarUrl).toMatch(/^https:\/\/res\.cloudinary\.com\/.+\/img-1\.webp$/);

    await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', PNG_1X1, { filename: 'me2.png', contentType: 'image/png' })
      .expect(200);
    expect(images.destroyed).toEqual(['medicycle/test/avatars/img-1']);

    const removed = await request(app)
      .delete('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .expect(200);
    expect(removed.body.user.avatarUrl).toBeNull();
    expect(images.destroyed).toEqual(['medicycle/test/avatars/img-1', 'medicycle/test/avatars/img-2']);
  });

  it('rejects files that are not real images regardless of the declared type', async () => {
    const images = new FakeImageStorage();
    const app = buildApp({ images });
    const { accessToken } = await registerUser(app);
    const res = await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', Buffer.from('<script>alert(1)</script>'), {
        filename: 'evil.png',
        contentType: 'image/png',
      })
      .expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(images.uploads).toHaveLength(0);
  });

  it('rejects oversized files, missing files and non-multipart bodies', async () => {
    const app = buildApp({ env: { MAX_UPLOAD_MB: '0.1' } });
    const { accessToken } = await registerUser(app);
    const big = Buffer.concat([PNG_1X1, Buffer.alloc(200 * 1024)]);
    const tooBig = await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', big, { filename: 'big.png', contentType: 'image/png' })
      .expect(413);
    expect(tooBig.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .field('note', 'no file')
      .expect(400);
    await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .send({ avatar: 'x' })
      .expect(415);
    await request(app)
      .put('/api/v1/users/me/avatar')
      .attach('avatar', PNG_1X1, { filename: 'me.png', contentType: 'image/png' })
      .expect(401);
  });

  it('enforces the per-user daily upload quota (free-tier guardrail)', async () => {
    const app = buildApp({ env: { UPLOAD_USER_DAILY_LIMIT: '2' } });
    const { accessToken } = await registerUser(app);
    const upload = () =>
      request(app)
        .put('/api/v1/users/me/avatar')
        .set(...bearer(accessToken))
        .attach('avatar', PNG_1X1, { filename: 'me.png', contentType: 'image/png' });
    await upload().expect(200);
    await upload().expect(200);
    const third = await upload().expect(429);
    expect(third.body.error.code).toBe('QUOTA_EXCEEDED');
  });

  it('explains clearly when uploads are not configured', async () => {
    const app = buildApp({ images: new DisabledImageStorage() });
    const { accessToken } = await registerUser(app);
    const res = await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', PNG_1X1, { filename: 'me.png', contentType: 'image/png' })
      .expect(503);
    expect(res.body.error.message).toMatch(/not configured/);
  });

  it('reports storage outages without changing the profile', async () => {
    const images = new FakeImageStorage();
    images.failUploads = true;
    const app = buildApp({ images });
    const { accessToken, user } = await registerUser(app);
    await request(app)
      .put('/api/v1/users/me/avatar')
      .set(...bearer(accessToken))
      .attach('avatar', PNG_1X1, { filename: 'me.png', contentType: 'image/png' })
      .expect(500);
    expect(await User.findById(user.id)).toMatchObject({ avatar: null });
  });
});
