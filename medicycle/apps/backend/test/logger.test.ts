import { describe, expect, it } from 'vitest';
import { createLogger, redactMongoUri } from '../src/lib/logger.js';
import { captureLogs } from './helpers.js';

describe('logger redaction', () => {
  it('redacts secrets, tokens, credentials and coordinates', () => {
    const capture = captureLogs();
    const logger = createLogger({ level: 'info', destination: capture.stream });
    logger.info(
      {
        password: 'P@ssw0rd!',
        refreshToken: 'rt-123',
        user: { email: 'a@b.c', passwordHash: 'hash-xyz', location: { latitude: 12.34, longitude: 56.78 } },
        req: { headers: { authorization: 'Bearer abc.def.ghi', cookie: 'mc_rt=zzz' } },
      },
      'test line',
    );
    const text = capture.text();
    for (const secret of ['P@ssw0rd!', 'rt-123', 'hash-xyz', 'abc.def.ghi', 'mc_rt=zzz', '12.34', '56.78']) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('[REDACTED]');
    expect(text).toContain('a@b.c');
  });

  it('removes credentials from MongoDB URIs', () => {
    expect(redactMongoUri('mongodb+srv://user:pa55@cluster0.abc.mongodb.net/medicycle')).toBe(
      'mongodb+srv://[REDACTED]@cluster0.abc.mongodb.net/medicycle',
    );
    expect(redactMongoUri('mongodb://localhost:27017/medicycle')).toBe('mongodb://localhost:27017/medicycle');
  });
});
