import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { describe, expect, it } from 'vitest';
import type { AuditEventView, SecurityActivityItem } from '@medicycle/shared';
import { renderApp, signInAs, testUser } from '../../test/app';
import { server } from '../../test/server';

const admin = { ...testUser, role: 'ADMIN' as const, name: 'Ada Admin' };

function event(seq: number, overrides: Partial<AuditEventView> = {}): AuditEventView {
  return {
    id: seq.toString(16).padStart(24, '0'),
    seq,
    at: '2026-12-01T05:30:00.000Z',
    action: 'auth.login.failure',
    severity: 'WARNING',
    outcome: 'failure',
    actor: null,
    actorRole: null,
    subject: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Bob Kumar', email: 'bob@example.test' },
    entityType: null,
    entityId: null,
    requestId: `req-${seq}`,
    ipHash: 'abcdef0123456789abcdef01',
    device: { browser: 'Chrome', os: 'Windows', deviceType: 'desktop' },
    metadata: { reason: 'wrong_password', attempts: 2 },
    hash: 'f'.repeat(64),
    prevHash: 'e'.repeat(64),
    ...overrides,
  };
}

describe('AuditLogPage', () => {
  it('is blocked for non-administrators', async () => {
    signInAs();
    renderApp('/admin/audit');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('lists events, loads more pages and shows full details', async () => {
    signInAs(admin);
    const cursors: Array<string | null> = [];
    server.use(
      http.get('*/api/v1/admin/audit-events', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        return cursor
          ? HttpResponse.json({
              events: [event(1, { action: 'auth.register', severity: 'INFO', outcome: 'success' })],
              nextCursor: null,
            })
          : HttpResponse.json({
              events: [
                event(3, { action: 'auth.refresh.reuse_detected', severity: 'CRITICAL', outcome: 'denied' }),
                event(2),
              ],
              nextCursor: '2',
            });
      }),
    );
    renderApp('/admin/audit');
    expect(await screen.findByRole('button', { name: /Stolen session token detected/ })).toBeInTheDocument();
    expect(screen.getAllByText('Critical').length).toBe(2); // filter chip + badge

    // Infinite scroll may already have fetched page 2; otherwise use the button.
    const more = screen.queryByRole('button', { name: 'Load more' });
    if (more) await userEvent.click(more);
    expect(await screen.findByRole('button', { name: /Account created/ })).toBeInTheDocument();
    expect(cursors).toEqual([null, '2']);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Failed sign-in attempt/ }));
    const dialog = screen.getByRole('dialog', { name: 'Failed sign-in attempt' });
    expect(within(dialog).getByText('Bob Kumar (bob@example.test)')).toBeInTheDocument();
    expect(within(dialog).getByText('req-2')).toBeInTheDocument();
    expect(within(dialog).getByText(/"wrong_password"/)).toBeInTheDocument();
  });

  it('sends filters to the server and keeps them in the URL', async () => {
    signInAs(admin);
    const requests: URLSearchParams[] = [];
    server.use(
      http.get('*/api/v1/admin/audit-events', ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ events: [], nextCursor: null });
      }),
    );
    const { router } = renderApp('/admin/audit');
    expect(await screen.findByText('No events match these filters')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/User email/), 'bob@example.test');
    await userEvent.selectOptions(screen.getByLabelText('Action'), 'auth.login.failure');
    await userEvent.click(screen.getByRole('button', { name: 'High' }));
    await userEvent.click(screen.getByRole('button', { name: 'Critical' }));
    expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.type(screen.getByLabelText(/From/), '2026-11-01');
    await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    await waitFor(() => expect(requests.length).toBe(2));
    const last = requests[1]!;
    expect(last.get('user')).toBe('bob@example.test');
    expect(last.get('action')).toBe('auth.login.failure');
    expect(last.getAll('severity')).toEqual(['HIGH', 'CRITICAL']);
    expect(last.get('from')).toBe('2026-11-01');
    expect(router.state.location.search).toContain('severity=HIGH');

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('verifies integrity and reports tampering', async () => {
    signInAs(admin);
    let ok = true;
    server.use(
      http.get('*/api/v1/admin/audit-events', () =>
        HttpResponse.json({ events: [event(1)], nextCursor: null }),
      ),
      http.post('*/api/v1/admin/audit-events/verify', () =>
        HttpResponse.json({
          ok,
          checked: 41,
          headSeq: 41,
          brokenAtSeq: ok ? null : 7,
          reason: ok ? null : 'Event 7 was modified',
          verifiedAt: '2026-12-01T06:00:00.000Z',
        }),
      ),
    );
    renderApp('/admin/audit');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify integrity' }));
    expect(await screen.findByText('Audit log intact')).toBeInTheDocument();
    expect(screen.getByText(/Checked 41 events/)).toBeInTheDocument();

    ok = false;
    await userEvent.click(screen.getByRole('button', { name: 'Verify integrity' }));
    expect(await screen.findByText('Tampering detected')).toBeInTheDocument();
    expect(screen.getByText(/Event 7 was modified \(sequence 7\)/)).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    signInAs(admin);
    server.use(
      http.get('*/api/v1/admin/audit-events', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Boom.', requestId: 'r1' } },
          { status: 500 },
        ),
      ),
    );
    renderApp('/admin/audit');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByText('Reference: r1')).toBeInTheDocument();
  });
});

const activity = (id: string, overrides: Partial<SecurityActivityItem> = {}): SecurityActivityItem => ({
  id,
  at: '2026-12-01T05:30:00.000Z',
  action: 'auth.login.success',
  severity: 'INFO',
  outcome: 'success',
  device: { browser: 'Safari', os: 'iOS', deviceType: 'mobile' },
  byAdministrator: false,
  ...overrides,
});

describe('SecurityActivityPage', () => {
  it('lists the user’s security events with plain-language labels', async () => {
    signInAs();
    server.use(
      http.get('*/api/v1/users/me/security-activity', () =>
        HttpResponse.json({
          events: [
            activity('a'),
            activity('b', { action: 'auth.lockout', severity: 'HIGH', outcome: 'denied', device: null }),
            activity('c', { action: 'admin.user.suspended', severity: 'HIGH', byAdministrator: true }),
            activity('d', { action: 'auth.password.changed', severity: 'WARNING', outcome: 'failure' }),
          ],
          nextCursor: null,
        }),
      ),
    );
    renderApp('/settings/security');
    expect(await screen.findByText('Signed in')).toBeInTheDocument();
    expect(screen.getAllByText(/Safari on iOS/)).toHaveLength(3);
    expect(screen.getByText('Account temporarily locked')).toHaveClass('text-danger');
    expect(screen.getByText(/by an administrator/)).toBeInTheDocument();
    expect(screen.getByText('Password change failed (wrong current password)')).toBeInTheDocument();
  });

  it('shows an empty state and is reachable from Settings', async () => {
    signInAs();
    server.use(
      http.get('*/api/v1/users/me/security-activity', () =>
        HttpResponse.json({ events: [], nextCursor: null }),
      ),
    );
    renderApp('/settings');
    await userEvent.click(await screen.findByRole('link', { name: /Security activity/ }));
    expect(await screen.findByText('No security activity yet')).toBeInTheDocument();
  });

  it('shows the Administration section only to administrators', async () => {
    signInAs();
    const user = renderApp('/settings');
    expect(await screen.findByRole('heading', { name: 'Account and security' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit log/ })).not.toBeInTheDocument();
    user.unmount();

    signInAs(admin);
    renderApp('/settings');
    expect(await screen.findByRole('heading', { name: 'Administration' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Audit log/ }).length).toBeGreaterThan(0);
  });
});
