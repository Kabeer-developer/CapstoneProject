import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import type { Logger } from 'pino';
import { redactMongoUri } from '../lib/logger.js';

mongoose.set('strictQuery', true);
// Wraps user-supplied filter values in $eq so objects like { $ne: null } cannot become operators.
mongoose.set('sanitizeFilter', true);

export interface ConnectOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  serverSelectionTimeoutMs?: number;
  signal?: AbortSignal;
}

let listenersAttached = false;

function attachConnectionListeners(logger: Logger): void {
  if (listenersAttached) return;
  listenersAttached = true;
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err: Error) => logger.error({ err: err.message }, 'MongoDB error'));
}

/** Connects with exponential backoff. Resolves once connected; rejects after maxAttempts or abort. */
export async function connectWithRetry(
  uri: string,
  logger: Logger,
  {
    maxAttempts = Number.POSITIVE_INFINITY,
    initialDelayMs = 1000,
    maxDelayMs = 30_000,
    serverSelectionTimeoutMs = 5000,
    signal,
  }: ConnectOptions = {},
): Promise<void> {
  attachConnectionListeners(logger);
  const target = redactMongoUri(uri);

  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted();
    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: serverSelectionTimeoutMs,
        maxPoolSize: 10,
        autoIndex: true,
      });
      logger.info({ target, attempt }, 'MongoDB connected');
      return;
    } catch (err) {
      if (attempt >= maxAttempts || signal?.aborted) throw err;
      const delayMs = Math.min(initialDelayMs * 2 ** (attempt - 1), maxDelayMs);
      logger.warn(
        { target, attempt, delayMs, reason: (err as Error).message },
        'MongoDB connection failed; retrying',
      );
      await sleep(delayMs, undefined, { signal });
    }
  }
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

/** Round-trips a ping so readiness reflects a working connection, not just a cached state. */
export async function pingDatabase(timeoutMs = 2000): Promise<boolean> {
  const db = mongoose.connection.db;
  if (!isDatabaseConnected() || !db) return false;
  try {
    await Promise.race([
      db.admin().ping(),
      sleep(timeoutMs, undefined, { ref: false }).then(() => {
        throw new Error('ping timeout');
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
