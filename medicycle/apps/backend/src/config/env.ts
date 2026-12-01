import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const PLACEHOLDER_PATTERNS = [
  /change[-_ ]?me/i,
  /replace/i,
  /placeholder/i,
  /^your[-_ ]/i,
  /example/i,
  /^(secret|password|changeit|default|test|dev|todo|xxx+|null|undefined)$/i,
  /[<>]/,
];

/** True when a value looks like a template placeholder instead of a real secret. */
export function isPlaceholderSecret(value: string): boolean {
  if (PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value))) return true;
  // Repeated characters ("aaaa...") or very low variety ("abababab...") are not real secrets.
  return new Set(value).size < 10;
}

const secret = (name: string) =>
  z
    .string({ error: `${name} is required` })
    .min(32, `${name} must be at least 32 characters`)
    .refine((value) => !isPlaceholderSecret(value), {
      message: `${name} looks like a placeholder; generate a random value`,
    });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const DURATION_UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

/** Parses durations like 900, 15m, 12h or 30d into seconds. */
const duration = (name: string) =>
  z.union([z.number(), z.string()]).transform((value, ctx) => {
    const match = /^(\d+)\s*([smhd])?$/i.exec(String(value).trim());
    if (!match) {
      ctx.addIssue({ code: 'custom', message: `${name} must look like 900, 15m, 12h or 30d` });
      return z.NEVER;
    }
    const seconds = Number(match[1]) * (DURATION_UNITS[(match[2] ?? 's').toLowerCase()] ?? 1);
    if (seconds < 1) {
      ctx.addIssue({ code: 'custom', message: `${name} must be positive` });
      return z.NEVER;
    }
    return seconds;
  });

const originList = z.string({ error: 'APP_ORIGIN is required' }).transform((value, ctx) => {
  const origins = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'APP_ORIGIN must list at least one origin' });
    return z.NEVER;
  }
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      ctx.addIssue({ code: 'custom', message: `APP_ORIGIN entry is not a valid URL: ${origin}` });
      return z.NEVER;
    }
    if (parsed.origin !== origin.replace(/\/$/, '')) {
      ctx.addIssue({
        code: 'custom',
        message: `APP_ORIGIN entries must be bare origins (scheme://host[:port]): ${origin}`,
      });
      return z.NEVER;
    }
  }
  return origins.map((origin) => origin.replace(/\/$/, ''));
});

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_ORIGIN: originList,
    MONGODB_URI: z
      .string({ error: 'MONGODB_URI is required' })
      .regex(/^mongodb(\+srv)?:\/\/.+/, 'MONGODB_URI must start with mongodb:// or mongodb+srv://'),
    JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET'),
    JWT_REFRESH_SECRET: secret('JWT_REFRESH_SECRET'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    JSON_BODY_LIMIT: z
      .string()
      .regex(/^\d+(b|kb|mb)$/i, 'JSON_BODY_LIMIT must look like 100kb or 1mb')
      .default('100kb'),
    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    SERVE_WEB: z.stringbool().optional(),
    WEB_DIST_DIR: z.string().optional(),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
    ACCESS_TOKEN_TTL: duration('ACCESS_TOKEN_TTL').default(15 * 60),
    REFRESH_TOKEN_TTL: duration('REFRESH_TOKEN_TTL').default(30 * 24 * 60 * 60),
    REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(20),
    COOKIE_SECURE: z.stringbool().optional(),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(5),
    LOCKOUT_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(15),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(15 * 60 * 1000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
    CLOUDINARY_CLOUD_NAME: z.string().trim().min(1).optional(),
    CLOUDINARY_API_KEY: z.string().trim().min(1).optional(),
    CLOUDINARY_API_SECRET: z.string().trim().min(1).optional(),
    CLOUDINARY_FOLDER: z
      .string()
      .regex(/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/i, 'CLOUDINARY_FOLDER must look like medicycle/dev')
      .default('medicycle/dev'),
    MAX_UPLOAD_MB: z.coerce.number().min(0.1).max(10).default(2),
    UPLOAD_USER_DAILY_LIMIT: z.coerce.number().int().min(1).default(30),
    /** Keys the audit hash chain and IP/email hashes. Separate from JWT secrets so those can rotate. */
    AUDIT_HMAC_SECRET: z
      .string()
      .min(32, 'AUDIT_HMAC_SECRET must be at least 32 characters')
      .refine((value) => !isPlaceholderSecret(value), {
        message: 'AUDIT_HMAC_SECRET looks like a placeholder; generate a random value',
      })
      .optional(),
  })
  .superRefine((env, ctx) => {
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be different from JWT_ACCESS_SECRET',
      });
    }
    if (env.NODE_ENV === 'production') {
      if (!env.AUDIT_HMAC_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['AUDIT_HMAC_SECRET'],
          message: 'AUDIT_HMAC_SECRET is required in production',
        });
      }
      for (const origin of env.APP_ORIGIN) {
        const url = new URL(origin);
        if (url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['APP_ORIGIN'],
            message: `APP_ORIGIN must use https in production: ${origin}`,
          });
        }
      }
    }
    const cloudinaryKeys = [env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET];
    const configured = cloudinaryKeys.filter(Boolean).length;
    if (configured > 0 && configured < cloudinaryKeys.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_API_SECRET'],
        message: 'Set all of CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET, or none',
      });
    }
    if (env.CLOUDINARY_API_SECRET && isPlaceholderSecret(env.CLOUDINARY_API_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_API_SECRET'],
        message: 'CLOUDINARY_API_SECRET looks like a placeholder',
      });
    }
    if (env.ACCESS_TOKEN_TTL >= env.REFRESH_TOKEN_TTL) {
      ctx.addIssue({
        code: 'custom',
        path: ['ACCESS_TOKEN_TTL'],
        message: 'ACCESS_TOKEN_TTL must be shorter than REFRESH_TOKEN_TTL',
      });
    }
  })
  .transform((env) => ({
    ...env,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    serveWeb: env.SERVE_WEB ?? env.NODE_ENV === 'production',
    cookieSecure: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
    cloudinaryConfigured: Boolean(
      env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET,
    ),
    // Development/test fallback only; production requires AUDIT_HMAC_SECRET (validated above).
    auditSecret:
      env.AUDIT_HMAC_SECRET ??
      createHmac('sha256', env.JWT_REFRESH_SECRET).update('medicycle-audit-dev-key-v1').digest('base64url'),
    webDistDir: env.WEB_DIST_DIR ?? fileURLToPath(new URL('../../../web/dist', import.meta.url)),
  }));

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/** Validates configuration. Error messages name variables but never echo their values. */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const key = issue.path.join('.') || 'env';
      return issue.message.startsWith(key) ? issue.message : `${key}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}

/** Loads the repo-root `.env` (or ENV_FILE) for local development. Real env vars win. */
export function loadEnvFile(): void {
  if (process.env.NODE_ENV === 'test') return;
  const path = process.env.ENV_FILE ?? fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}
