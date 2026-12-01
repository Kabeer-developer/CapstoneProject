import { z } from 'zod';
import { ERROR_CODES } from './errors.js';

const errorCodeValues = Object.values(ERROR_CODES) as [string, ...string[]];

export const errorDetailSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type ErrorDetail = z.infer<typeof errorDetailSchema>;

/** Standard error envelope returned by every failing API response. */
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(errorCodeValues),
    message: z.string(),
    details: z.array(errorDetailSchema).optional(),
    requestId: z.string(),
  }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

export const healthLiveSchema = z.object({
  status: z.literal('ok'),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
});
export type HealthLive = z.infer<typeof healthLiveSchema>;

export const dependencyStatusSchema = z.enum(['up', 'down']);

export const healthReadySchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    database: dependencyStatusSchema,
  }),
  version: z.string(),
  environment: z.string(),
  timestamp: z.iso.datetime(),
});
export type HealthReady = z.infer<typeof healthReadySchema>;

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Must be a valid id');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
