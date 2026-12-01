import {
  auditEventPageSchema,
  auditVerifyResultSchema,
  securityActivityPageSchema,
  type AuditEventPage,
  type AuditVerifyResult,
} from '@medicycle/shared';
import type { z } from 'zod';
import { apiClient } from '../../api/client';

export interface AuditFilters {
  user?: string;
  action?: string;
  severity?: string[];
  from?: string;
  to?: string;
}

export async function fetchAuditEvents(
  filters: AuditFilters,
  cursor?: string | null,
): Promise<AuditEventPage> {
  const params = new URLSearchParams();
  if (filters.user) params.set('user', filters.user);
  if (filters.action) params.set('action', filters.action);
  for (const severity of filters.severity ?? []) params.append('severity', severity);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', '25');
  const res = await apiClient.get<unknown>('/admin/audit-events', { params });
  return auditEventPageSchema.parse(res.data);
}

export async function verifyAuditChain(): Promise<AuditVerifyResult> {
  const res = await apiClient.post<unknown>('/admin/audit-events/verify', null, { timeout: 60_000 });
  return auditVerifyResultSchema.parse(res.data);
}

export type SecurityActivityPage = z.infer<typeof securityActivityPageSchema>;

export async function fetchSecurityActivity(cursor?: string | null): Promise<SecurityActivityPage> {
  const res = await apiClient.get<unknown>('/users/me/security-activity', {
    params: cursor ? { cursor, limit: 20 } : { limit: 20 },
  });
  return securityActivityPageSchema.parse(res.data);
}
