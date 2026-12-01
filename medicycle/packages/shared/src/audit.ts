import { z } from 'zod';

export const AUDIT_SEVERITIES = ['INFO', 'WARNING', 'HIGH', 'CRITICAL'] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** Every audited action and its default severity. */
export const AUDIT_ACTIONS = {
  'auth.register': 'INFO',
  'auth.login.success': 'INFO',
  'auth.login.failure': 'WARNING',
  'auth.login.blocked': 'WARNING',
  'auth.login.locked': 'WARNING',
  'auth.lockout': 'HIGH',
  'auth.refresh.reuse_detected': 'CRITICAL',
  'auth.logout': 'INFO',
  'auth.logout_all': 'INFO',
  'auth.session.revoked': 'INFO',
  'auth.password.changed': 'WARNING',
  'auth.csrf.failed': 'WARNING',
  'account.deactivated': 'WARNING',
  'admin.user.suspended': 'HIGH',
  'admin.user.unsuspended': 'WARNING',
  'admin.superadmin.seeded': 'HIGH',
  'authz.denied': 'WARNING',
  'authz.idor_blocked': 'HIGH',
  'audit.chain.verified': 'INFO',
  'audit.chain.broken': 'CRITICAL',
} as const satisfies Record<string, AuditSeverity>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export const AUDIT_ACTION_NAMES = Object.keys(AUDIT_ACTIONS) as [AuditAction, ...AuditAction[]];

/** Actions shown to users in their own "Security activity" list. */
export const SECURITY_ACTIVITY_ACTIONS: readonly AuditAction[] = [
  'auth.register',
  'auth.login.success',
  'auth.login.failure',
  'auth.login.blocked',
  'auth.login.locked',
  'auth.lockout',
  'auth.refresh.reuse_detected',
  'auth.logout',
  'auth.logout_all',
  'auth.session.revoked',
  'auth.password.changed',
  'account.deactivated',
  'admin.user.suspended',
  'admin.user.unsuspended',
];

const deviceSchema = z.object({
  browser: z.string(),
  os: z.string(),
  deviceType: z.string(),
});

const auditUserRefSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
});
export type AuditUserRef = z.infer<typeof auditUserRefSchema>;

/** Full event as shown to administrators. */
export const auditEventSchema = z.object({
  id: z.string(),
  seq: z.number().int(),
  at: z.string(),
  action: z.enum(AUDIT_ACTION_NAMES),
  severity: z.enum(AUDIT_SEVERITIES),
  outcome: z.enum(AUDIT_OUTCOMES),
  actor: auditUserRefSchema.nullable(),
  actorRole: z.string().nullable(),
  subject: auditUserRefSchema.nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  requestId: z.string().nullable(),
  ipHash: z.string().nullable(),
  device: deviceSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()),
  hash: z.string(),
  prevHash: z.string(),
});
export type AuditEventView = z.infer<typeof auditEventSchema>;

export const auditEventPageSchema = z.object({
  events: z.array(auditEventSchema),
  nextCursor: z.string().nullable(),
});
export type AuditEventPage = z.infer<typeof auditEventPageSchema>;

const isoDate = z.iso.date().or(z.iso.datetime());

export const auditQuerySchema = z
  .object({
    user: z.string().trim().max(254).optional(),
    action: z.enum(AUDIT_ACTION_NAMES).optional(),
    severity: z
      .union([z.enum(AUDIT_SEVERITIES), z.array(z.enum(AUDIT_SEVERITIES))])
      .transform((value) => (Array.isArray(value) ? value : [value]))
      .optional(),
    entityType: z.string().trim().max(40).optional(),
    entityId: z.string().trim().max(64).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    cursor: z.string().regex(/^\d+$/, 'Invalid cursor').optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditVerifyResultSchema = z.object({
  ok: z.boolean(),
  checked: z.number().int(),
  headSeq: z.number().int().nullable(),
  brokenAtSeq: z.number().int().nullable(),
  reason: z.string().nullable(),
  verifiedAt: z.string(),
});
export type AuditVerifyResult = z.infer<typeof auditVerifyResultSchema>;

/** What users see about their own account: no IP hashes, metadata, or other people's details. */
export const securityActivityItemSchema = z.object({
  id: z.string(),
  at: z.string(),
  action: z.enum(AUDIT_ACTION_NAMES),
  severity: z.enum(AUDIT_SEVERITIES),
  outcome: z.enum(AUDIT_OUTCOMES),
  device: deviceSchema.nullable(),
  byAdministrator: z.boolean(),
});
export type SecurityActivityItem = z.infer<typeof securityActivityItemSchema>;

export const securityActivityPageSchema = z.object({
  events: z.array(securityActivityItemSchema),
  nextCursor: z.string().nullable(),
});

export const securityActivityQuerySchema = z
  .object({
    cursor: z.string().regex(/^\d+$/, 'Invalid cursor').optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
