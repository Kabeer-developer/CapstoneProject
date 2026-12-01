import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  ERROR_MESSAGES,
  errorEnvelopeSchema,
  healthReadySchema,
  objectIdSchema,
  paginationQuerySchema,
} from './index.js';

describe('shared schemas', () => {
  it('accepts a valid error envelope and rejects unknown codes', () => {
    const ok = errorEnvelopeSchema.safeParse({
      error: { code: 'NOT_FOUND', message: 'x', requestId: 'r1' },
    });
    expect(ok.success).toBe(true);

    const bad = errorEnvelopeSchema.safeParse({
      error: { code: 'MADE_UP', message: 'x', requestId: 'r1' },
    });
    expect(bad.success).toBe(false);
  });

  it('has a default message for every error code', () => {
    for (const code of Object.values(ERROR_CODES)) {
      expect(ERROR_MESSAGES[code]).toBeTruthy();
    }
  });

  it('validates readiness payloads', () => {
    expect(
      healthReadySchema.safeParse({
        status: 'ready',
        checks: { database: 'up' },
        version: '0.1.0',
        environment: 'test',
        timestamp: new Date().toISOString(),
      }).success,
    ).toBe(true);
    expect(healthReadySchema.safeParse({ status: 'ready' }).success).toBe(false);
  });

  it('validates object ids', () => {
    expect(objectIdSchema.safeParse('507f1f77bcf86cd799439011').success).toBe(true);
    expect(objectIdSchema.safeParse('507f1f77bcf86cd79943901').success).toBe(false);
    expect(objectIdSchema.safeParse({ $gt: '' }).success).toBe(false);
  });

  it('coerces and bounds pagination', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationQuerySchema.parse({ page: '3', limit: '50' })).toEqual({ page: 3, limit: 50 });
    expect(paginationQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ page: '0' }).success).toBe(false);
  });
});
