import { describe, expect, it } from 'vitest';
import {
  changePasswordSchema,
  deactivateAccountSchema,
  loginSchema,
  passwordSchema,
  registerSchema,
  updateProfileSchema,
} from './index.js';

describe('auth schemas', () => {
  it('normalizes email and accepts a valid registration', () => {
    const parsed = registerSchema.parse({
      name: '  Asha Rao ',
      email: '  Asha@Example.COM ',
      password: 'correct horse 42',
    });
    expect(parsed).toEqual({ name: 'Asha Rao', email: 'asha@example.com', password: 'correct horse 42' });
  });

  it('rejects self-assigned roles and other unknown fields', () => {
    const result = registerSchema.safeParse({
      name: 'Asha',
      email: 'asha@example.com',
      password: 'correct horse 42',
      role: 'ADMIN',
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ['short1', 'Use at least'],
    ['onlyletterspassword', 'one letter and one number'],
    ['12345678901', 'one letter and one number'],
    [`a1${'é'.repeat(40)}`, 'too long'],
  ])('rejects weak or oversized password %s', (password, message) => {
    const result = passwordSchema.safeParse(password);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message).join(' ')).toContain(message);
  });

  it('rejects malformed login emails', () => {
    expect(loginSchema.safeParse({ email: 'nope', password: 'x' }).success).toBe(false);
  });

  it('only allows name, phone and area in profile updates', () => {
    expect(updateProfileSchema.safeParse({ name: 'New Name', phone: null, area: 'Pune' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ email: 'x@y.z' }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ status: 'active' }).success).toBe(false);
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ phone: 'call me' }).success).toBe(false);
  });

  it('requires a different new password', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'correct horse 42',
      newPassword: 'correct horse 42',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['newPassword']);
  });

  it('requires the exact deactivation confirmation word', () => {
    expect(deactivateAccountSchema.safeParse({ password: 'x', confirmation: 'DEACTIVATE' }).success).toBe(
      true,
    );
    expect(deactivateAccountSchema.safeParse({ password: 'x', confirmation: 'deactivate' }).success).toBe(
      false,
    );
  });
});
