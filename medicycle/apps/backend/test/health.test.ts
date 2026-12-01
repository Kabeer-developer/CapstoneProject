import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { healthLiveSchema, healthReadySchema } from '@medicycle/shared';
import { connectWithRetry, disconnectDatabase, isDatabaseConnected, pingDatabase } from '../src/db/mongo.js';
import { buildApp, silentLogger } from './helpers.js';

describe('GET /health/live', () => {
  it('returns 200 without touching the database', async () => {
    const app = buildApp({ checkDatabase: () => Promise.resolve(false) });
    const res = await request(app).get('/health/live').expect(200);
    expect(healthLiveSchema.parse(res.body).status).toBe('ok');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();
  });
});

describe('GET /health/ready (stubbed database)', () => {
  it('returns 503 when the database check fails', async () => {
    const res = await request(buildApp({ checkDatabase: () => Promise.resolve(false) }))
      .get('/health/ready')
      .expect(503);
    const body = healthReadySchema.parse(res.body);
    expect(body).toMatchObject({ status: 'not_ready', checks: { database: 'down' }, environment: 'test' });
  });

  it('returns 503 when the database check throws', async () => {
    const res = await request(buildApp({ checkDatabase: () => Promise.reject(new Error('boom')) }))
      .get('/health/ready')
      .expect(503);
    expect(res.body.checks.database).toBe('down');
  });
});

describe('MongoDB connection and readiness (real MongoDB)', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  });

  afterAll(async () => {
    await disconnectDatabase();
    await replSet?.stop();
  });

  it('reports not ready before connecting', async () => {
    expect(isDatabaseConnected()).toBe(false);
    expect(await pingDatabase()).toBe(false);
    await request(buildApp({ checkDatabase: () => pingDatabase() }))
      .get('/health/ready')
      .expect(503);
  });

  it('gives up after maxAttempts against an unreachable server', async () => {
    await expect(
      connectWithRetry('mongodb://127.0.0.1:1/unreachable', silentLogger, {
        maxAttempts: 2,
        initialDelayMs: 10,
        serverSelectionTimeoutMs: 200,
      }),
    ).rejects.toThrow();
    await mongoose.disconnect();
  });

  it('stops retrying when aborted', async () => {
    const controller = new AbortController();
    const pending = connectWithRetry('mongodb://127.0.0.1:1/unreachable', silentLogger, {
      initialDelayMs: 60_000,
      serverSelectionTimeoutMs: 200,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 500);
    await expect(pending).rejects.toThrow();
    await mongoose.disconnect();
  });

  it('connects and reports ready with a real replica set', async () => {
    await connectWithRetry(replSet.getUri('medicycle_test'), silentLogger, { maxAttempts: 3 });
    expect(isDatabaseConnected()).toBe(true);
    const res = await request(buildApp({ checkDatabase: () => pingDatabase() }))
      .get('/health/ready')
      .expect(200);
    expect(healthReadySchema.parse(res.body)).toMatchObject({ status: 'ready', checks: { database: 'up' } });
  });

  it('applies sanitizeFilter so operator objects in filters are neutralised', async () => {
    const Probe = mongoose.model(
      'Probe',
      new mongoose.Schema({ name: String, meta: mongoose.Schema.Types.Mixed }),
    );
    await Probe.create({ name: 'secret-row', meta: { a: 1 } });
    // Typed path: the operator object is wrapped in $eq and fails to cast instead of matching.
    await expect(Probe.find({ name: { $ne: null } as unknown as string })).rejects.toThrow(/Cast to string/);
    // Untyped path: wrapped in $eq, so it matches nothing instead of every document.
    expect(await Probe.find({ meta: { $ne: null } })).toHaveLength(0);
    expect(await Probe.find({ name: 'secret-row' })).toHaveLength(1);
    await Probe.collection.drop();
  });

  it('reports not ready again after disconnecting', async () => {
    await disconnectDatabase();
    await request(buildApp({ checkDatabase: () => pingDatabase() }))
      .get('/health/ready')
      .expect(503);
  });
});
