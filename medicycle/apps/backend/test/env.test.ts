import { describe, expect, it } from 'vitest';
import { EnvValidationError, isPlaceholderSecret, parseEnv } from '../src/config/env.js';
import { validEnvSource } from './helpers.js';

function issuesFor(overrides: NodeJS.ProcessEnv): string[] {
  try {
    parseEnv({ ...validEnvSource, ...overrides });
  } catch (err) {
    if (err instanceof EnvValidationError) return err.issues;
    throw err;
  }
  return [];
}

describe('environment validation', () => {
  it('parses a valid configuration with defaults and derived flags', () => {
    const env = parseEnv({ ...validEnvSource, PORT: undefined, LOG_LEVEL: undefined });
    expect(env.PORT).toBe(4000);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.APP_ORIGIN).toEqual(['http://localhost:5173']);
    expect(env.JSON_BODY_LIMIT).toBe('100kb');
    expect(env.isTest).toBe(true);
    expect(env.serveWeb).toBe(false);
  });

  it('accepts a comma separated origin list and strips trailing slashes', () => {
    const env = parseEnv({
      ...validEnvSource,
      APP_ORIGIN: 'http://localhost:5173/, https://app.example.org',
    });
    expect(env.APP_ORIGIN).toEqual(['http://localhost:5173', 'https://app.example.org']);
  });

  it('reports every missing required variable', () => {
    const issues = issuesFor({
      APP_ORIGIN: undefined,
      MONGODB_URI: undefined,
      JWT_ACCESS_SECRET: undefined,
      JWT_REFRESH_SECRET: undefined,
    });
    expect(issues.join('\n')).toMatch(/APP_ORIGIN/);
    expect(issues.join('\n')).toMatch(/MONGODB_URI/);
    expect(issues.join('\n')).toMatch(/JWT_ACCESS_SECRET is required/);
    expect(issues.join('\n')).toMatch(/JWT_REFRESH_SECRET is required/);
  });

  it('rejects short secrets', () => {
    expect(issuesFor({ JWT_ACCESS_SECRET: 'tooShort123' })).toContain(
      'JWT_ACCESS_SECRET must be at least 32 characters',
    );
  });

  it.each([
    'change-me-change-me-change-me-change-me',
    'replace_with_a_long_random_secret_value_now',
    'your-super-long-jwt-secret-goes-right-here',
    '<generate-a-random-secret-of-32-or-more-chars>',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'abababababababababababababababababababab',
  ])('rejects placeholder secret %s', (value) => {
    expect(isPlaceholderSecret(value)).toBe(true);
    expect(issuesFor({ JWT_REFRESH_SECRET: value }).join('\n')).toMatch(/placeholder/);
  });

  it('rejects identical access and refresh secrets', () => {
    expect(issuesFor({ JWT_REFRESH_SECRET: validEnvSource.JWT_ACCESS_SECRET }).join('\n')).toMatch(
      /must be different/,
    );
  });

  it('rejects invalid Mongo URIs, origins, ports and body limits', () => {
    const issues = issuesFor({
      MONGODB_URI: 'postgres://db',
      APP_ORIGIN: 'http://localhost:5173/app',
      PORT: '99999',
      JSON_BODY_LIMIT: 'lots',
    }).join('\n');
    expect(issues).toMatch(/MONGODB_URI/);
    expect(issues).toMatch(/bare origins/);
    expect(issues).toMatch(/PORT/);
    expect(issues).toMatch(/JSON_BODY_LIMIT/);
  });

  it('requires https origins in production except for localhost', () => {
    expect(
      issuesFor({ NODE_ENV: 'production', APP_ORIGIN: 'http://medicycle.example.org' }).join('\n'),
    ).toMatch(/https in production/);
    const env = parseEnv({ ...validEnvSource, NODE_ENV: 'production', APP_ORIGIN: 'http://localhost:4000' });
    expect(env.serveWeb).toBe(true);
  });

  it('never echoes secret values in error messages', () => {
    const leaked = 'super-secret-but-short';
    const issues = issuesFor({ JWT_ACCESS_SECRET: leaked });
    expect(issues.join('\n')).not.toContain(leaked);
  });

  it('parses token lifetimes from durations and keeps access shorter than refresh', () => {
    const env = parseEnv({ ...validEnvSource, ACCESS_TOKEN_TTL: '10m', REFRESH_TOKEN_TTL: '7d' });
    expect(env.ACCESS_TOKEN_TTL).toBe(600);
    expect(env.REFRESH_TOKEN_TTL).toBe(604_800);
    expect(parseEnv(validEnvSource).ACCESS_TOKEN_TTL).toBe(900);
    expect(issuesFor({ ACCESS_TOKEN_TTL: 'soon' }).join('\n')).toMatch(/ACCESS_TOKEN_TTL must look like/);
    expect(issuesFor({ ACCESS_TOKEN_TTL: '31d' }).join('\n')).toMatch(/shorter than REFRESH_TOKEN_TTL/);
  });

  it('requires Cloudinary settings all together and treats them as optional otherwise', () => {
    expect(parseEnv(validEnvSource).cloudinaryConfigured).toBe(false);
    expect(issuesFor({ CLOUDINARY_CLOUD_NAME: 'demo' }).join('\n')).toMatch(/or none/);
    const env = parseEnv({
      ...validEnvSource,
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: '123456789012345',
      CLOUDINARY_API_SECRET: 'Xk3pQ9vR2mT7wL5nB8cJ1hF4gD6sA0eZ',
    });
    expect(env.cloudinaryConfigured).toBe(true);
    expect(env.CLOUDINARY_FOLDER).toBe('medicycle/dev');
    expect(issuesFor({ CLOUDINARY_FOLDER: '../escape' }).join('\n')).toMatch(/CLOUDINARY_FOLDER/);
  });

  it('enables Secure cookies by default only in production', () => {
    expect(parseEnv(validEnvSource).cookieSecure).toBe(false);
    expect(
      parseEnv({ ...validEnvSource, NODE_ENV: 'production', APP_ORIGIN: 'https://a.example' }).cookieSecure,
    ).toBe(true);
  });

  it('requires a real AUDIT_HMAC_SECRET in production and derives a dev key otherwise', () => {
    const prod = { ...validEnvSource, NODE_ENV: 'production', APP_ORIGIN: 'https://a.example' };
    expect(issuesFor({ ...prod, AUDIT_HMAC_SECRET: undefined }).join('\n')).toMatch(
      /AUDIT_HMAC_SECRET is required in production/,
    );
    expect(issuesFor({ AUDIT_HMAC_SECRET: 'change-me-change-me-change-me-change-me' }).join('\n')).toMatch(
      /AUDIT_HMAC_SECRET looks like a placeholder/,
    );
    const dev = parseEnv({ ...validEnvSource, AUDIT_HMAC_SECRET: undefined });
    expect(dev.auditSecret).toMatch(/^[\w-]{40,}$/);
    expect(dev.auditSecret).not.toBe(validEnvSource.JWT_REFRESH_SECRET);
    expect(parseEnv(validEnvSource).auditSecret).toBe(validEnvSource.AUDIT_HMAC_SECRET);
  });
});
