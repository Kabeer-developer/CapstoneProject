import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorEnvelopeSchema } from '@medicycle/shared';
import { AppError } from '../src/lib/app-error.js';
import { errorHandler, notFoundHandler, validate } from '../src/middleware/errors.js';
import { requestLogger } from '../src/middleware/request-logger.js';
import { findUnsafeKey } from '../src/middleware/sanitize.js';
import { TEST_ORIGIN, buildApp, silentLogger } from './helpers.js';

function expectEnvelope(body: unknown, code: string) {
  const parsed = errorEnvelopeSchema.parse(body);
  expect(parsed.error.code).toBe(code);
  expect(parsed.error.requestId).toBeTruthy();
  return parsed.error;
}

/** Minimal app wired with the real logging + error middleware for routes the main app lacks. */
function harness() {
  const app = express();
  app.use(requestLogger(silentLogger));
  app.use(express.json({ limit: '1kb' }));
  app.post(
    '/items/:id',
    validate({
      params: z.object({ id: z.string().regex(/^\d+$/) }),
      query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
      body: z.object({ name: z.string().min(2), extra: z.never().optional() }).strict(),
    }),
    (req, res) => {
      res.json({ params: req.params, query: req.query, body: req.body as unknown });
    },
  );
  app.get('/conflict', () => {
    throw new AppError('CONFLICT', 'Already taken');
  });
  app.get('/crash', () => {
    throw new Error('database password is hunter2');
  });
  app.get('/async-crash', async () => {
    await Promise.resolve();
    throw new Error('async failure');
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('error envelope', () => {
  it('returns NOT_FOUND for unknown routes with the request id', async () => {
    const res = await request(buildApp()).get('/api/v1/does-not-exist').expect(404);
    const error = expectEnvelope(res.body, 'NOT_FOUND');
    expect(error.requestId).toBe(res.headers['x-request-id']);
  });

  it('reuses a well-formed incoming X-Request-Id and replaces a malformed one', async () => {
    const good = await request(buildApp()).get('/nope').set('X-Request-Id', 'proxy-req-12345').expect(404);
    expect(good.headers['x-request-id']).toBe('proxy-req-12345');
    expect(good.body.error.requestId).toBe('proxy-req-12345');

    const bad = await request(buildApp()).get('/nope').set('X-Request-Id', 'bad id <script>').expect(404);
    expect(bad.headers['x-request-id']).not.toBe('bad id <script>');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns INVALID_JSON for malformed bodies', async () => {
    const res = await request(buildApp())
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .send('{"broken":')
      .expect(400);
    expectEnvelope(res.body, 'INVALID_JSON');
  });

  it('returns PAYLOAD_TOO_LARGE above the JSON limit', async () => {
    const res = await request(buildApp({ env: { JSON_BODY_LIMIT: '1kb' } }))
      .post('/api/v1')
      .send({ blob: 'x'.repeat(2048) })
      .expect(413);
    expectEnvelope(res.body, 'PAYLOAD_TOO_LARGE');
  });

  it('rejects Mongo operator and dotted keys in bodies', async () => {
    const res = await request(buildApp())
      .post('/api/v1')
      .send({ email: { $ne: null } })
      .expect(400);
    const error = expectEnvelope(res.body, 'VALIDATION_ERROR');
    expect(error.details?.[0]?.path).toBe('body.email.$ne');

    expect(findUnsafeKey({ a: [{ 'b.c': 1 }] })).toBe('a[0].b.c');
    expect(findUnsafeKey(JSON.parse('{"__proto__": {"admin": true}}'))).toBe('__proto__');
    expect(findUnsafeKey({ safe: { nested: ['ok'] } })).toBeNull();
  });

  it('maps Zod failures to VALIDATION_ERROR with field details', async () => {
    const res = await request(harness()).post('/items/abc?page=0').send({ name: 'x' }).expect(400);
    const error = expectEnvelope(res.body, 'VALIDATION_ERROR');
    expect(error.details?.map((d) => d.path)).toEqual(['id']);

    const bodyRes = await request(harness()).post('/items/1').send({ name: 'x', role: 'ADMIN' }).expect(400);
    const paths = expectEnvelope(bodyRes.body, 'VALIDATION_ERROR').details?.map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', '']));
  });

  it('passes parsed params, query and body to the handler', async () => {
    const res = await request(harness()).post('/items/7?page=3').send({ name: 'Paracetamol' }).expect(200);
    expect(res.body).toEqual({ params: { id: '7' }, query: { page: 3 }, body: { name: 'Paracetamol' } });
  });

  it('keeps AppError codes and messages', async () => {
    const res = await request(harness()).get('/conflict').expect(409);
    expect(expectEnvelope(res.body, 'CONFLICT').message).toBe('Already taken');
  });

  it('hides internal error details for sync and async failures', async () => {
    const res = await request(harness()).get('/crash').expect(500);
    const error = expectEnvelope(res.body, 'INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(error.message).toMatch(/Something went wrong/);

    const asyncRes = await request(harness()).get('/async-crash').expect(500);
    expectEnvelope(asyncRes.body, 'INTERNAL_ERROR');
  });
});

describe('HTTP hardening', () => {
  it('sets security headers including a CSP that allows Cloudinary images', async () => {
    const res = await request(buildApp()).get('/health/live').expect(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('img-src');
    expect(csp).toContain('https://res.cloudinary.com');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('upgrades insecure requests only in production behind a proxy', async () => {
    const res = await request(
      buildApp({
        env: { NODE_ENV: 'production', APP_ORIGIN: 'https://medicycle.onrender.com', TRUST_PROXY: '1' },
      }),
    ).get('/health/live');
    expect(res.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  });

  it('allows configured origins with credentials', async () => {
    const res = await request(buildApp()).get('/api/v1').set('Origin', TEST_ORIGIN).expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(TEST_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toContain('X-Request-Id');
  });

  it('answers CORS preflight for allowed origins', async () => {
    const res = await request(buildApp())
      .options('/api/v1')
      .set('Origin', TEST_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Idempotency-Key');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain('Idempotency-Key');
  });

  it('rejects disallowed origins with CORS_NOT_ALLOWED', async () => {
    const res = await request(buildApp()).get('/api/v1').set('Origin', 'https://evil.example').expect(403);
    expectEnvelope(res.body, 'CORS_NOT_ALLOWED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate limits the API with the standard envelope but never health checks', async () => {
    const app = buildApp({ env: { RATE_LIMIT_MAX: '2' } });
    await request(app).get('/api/v1').expect(200);
    await request(app).get('/api/v1').expect(200);
    const limited = await request(app).get('/api/v1').expect(429);
    expectEnvelope(limited.body, 'RATE_LIMITED');
    expect(limited.headers['ratelimit-policy']).toBeTruthy();
    for (let i = 0; i < 5; i += 1) await request(app).get('/health/live').expect(200);
  });

  it('marks API responses as non-cacheable', async () => {
    const res = await request(buildApp()).get('/api/v1').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ name: 'MediCycle AI', apiVersion: 'v1' });
  });
});
