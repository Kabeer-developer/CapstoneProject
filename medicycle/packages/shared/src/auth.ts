import { z } from 'zod';

export const ROLES = ['USER', 'ORG_MEMBER', 'ORG_ADMIN', 'ADMIN', 'SUPERADMIN'] as const;
export type Role = (typeof ROLES)[number];
export const ADMIN_ROLES: readonly Role[] = ['ADMIN', 'SUPERADMIN'];

export const USER_STATUSES = ['active', 'suspended', 'deactivated'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const PASSWORD_MIN_LENGTH = 10;
/** bcrypt only uses the first 72 bytes of a password. */
export const PASSWORD_MAX_BYTES = 72;

function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .refine((value) => utf8Length(value) <= PASSWORD_MAX_BYTES, 'Password is too long')
  .refine(
    (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
    'Include at least one letter and one number',
  );

export const personNameSchema = z
  .string()
  .trim()
  .min(2, 'Enter at least 2 characters')
  .max(80, 'Use at most 80 characters');

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number');

export const areaSchema = z.string().trim().min(2, 'Enter at least 2 characters').max(100, 'Too long');

/** Unknown keys are rejected, so roles/status can never be self-assigned. */
export const registerSchema = z
  .object({
    name: personNameSchema,
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Enter your password').max(200),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z
  .object({
    name: personNameSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    area: areaSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(200),
    newPassword: passwordSchema,
  })
  .strict()
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from your current one',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const DEACTIVATE_CONFIRMATION = 'DEACTIVATE';

export const deactivateAccountSchema = z
  .object({
    password: z.string().min(1, 'Enter your password').max(200),
    confirmation: z.literal(DEACTIVATE_CONFIRMATION, {
      error: `Type ${DEACTIVATE_CONFIRMATION} to confirm`,
    }),
  })
  .strict();
export type DeactivateAccountInput = z.infer<typeof deactivateAccountSchema>;

export const suspendUserSchema = z
  .object({ reason: z.string().trim().min(3, 'Give a reason').max(500) })
  .strict();
export type SuspendUserInput = z.infer<typeof suspendUserSchema>;

export const publicUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  status: z.enum(USER_STATUSES),
  phone: z.string().nullable(),
  area: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const authResponseSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: z.string(),
  user: publicUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const sessionInfoSchema = z.object({
  id: z.string(),
  browser: z.string(),
  os: z.string(),
  deviceType: z.enum(['desktop', 'mobile', 'tablet', 'unknown']),
  createdAt: z.string(),
  lastUsedAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const sessionListSchema = z.object({ sessions: z.array(sessionInfoSchema) });

/** Header that cookie-authenticated endpoints require (CSRF defence together with Origin checks). */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'XMLHttpRequest';
export const REFRESH_COOKIE_NAME = 'mc_rt';
