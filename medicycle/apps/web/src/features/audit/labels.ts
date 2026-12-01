import type { AuditAction, AuditOutcome, AuditSeverity } from '@medicycle/shared';

export const ACTION_LABELS: Record<AuditAction, string> = {
  'auth.register': 'Account created',
  'auth.login.success': 'Signed in',
  'auth.login.failure': 'Failed sign-in attempt',
  'auth.login.blocked': 'Sign-in blocked (account not active)',
  'auth.login.locked': 'Sign-in attempt while locked',
  'auth.lockout': 'Account temporarily locked',
  'auth.refresh.reuse_detected': 'Stolen session token detected',
  'auth.logout': 'Signed out',
  'auth.logout_all': 'Signed out everywhere',
  'auth.session.revoked': 'Device signed out',
  'auth.password.changed': 'Password changed',
  'auth.csrf.failed': 'Blocked cross-site request',
  'account.deactivated': 'Account deactivated',
  'admin.user.suspended': 'Account suspended',
  'admin.user.unsuspended': 'Account restored',
  'admin.superadmin.seeded': 'Super admin created',
  'authz.denied': 'Access denied',
  'authz.idor_blocked': "Blocked access to another user's data",
  'audit.chain.verified': 'Audit log verified',
  'audit.chain.broken': 'Audit log tampering detected',
};

const REFUSED_LABELS: Partial<Record<AuditAction, string>> = {
  'auth.password.changed': 'Password change failed (wrong current password)',
  'admin.user.suspended': 'Suspension refused',
  'account.deactivated': 'Deactivation refused',
};

export function actionLabel(action: AuditAction, outcome: AuditOutcome): string {
  if (outcome !== 'success' && REFUSED_LABELS[action]) return REFUSED_LABELS[action];
  return ACTION_LABELS[action] ?? action;
}

export const SEVERITY_STYLES: Record<AuditSeverity, string> = {
  INFO: 'bg-info-soft text-info border-info/40',
  WARNING: 'bg-warning-soft text-warning border-warning/40',
  HIGH: 'bg-danger-soft text-danger border-danger/40',
  CRITICAL: 'bg-danger text-white border-danger',
};

export const SEVERITY_LABELS: Record<AuditSeverity, string> = {
  INFO: 'Info',
  WARNING: 'Warning',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

export const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
