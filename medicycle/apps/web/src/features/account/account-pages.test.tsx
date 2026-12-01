import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInfo } from '@medicycle/shared';
import { authResponse, renderApp, signInAs, testUser } from '../../test/app';
import { server } from '../../test/server';
import { useAuthStore } from '../auth/auth-store';
import { installAuth } from '../auth/session';

// Canvas-based compression does not run in jsdom; pass the file through unchanged.
vi.mock('browser-image-compression', () => ({
  default: vi.fn((file: File) => Promise.resolve(file)),
}));

const envelope = (code: string, message: string, status: number, details?: unknown) =>
  HttpResponse.json({ error: { code, message, details, requestId: 'req-7' } }, { status });

let uninstall: () => void;
beforeEach(() => {
  uninstall = installAuth();
});
afterEach(() => uninstall());

describe('ProfilePage', () => {
  it('saves name, phone and area, sending empty optional fields as null', async () => {
    signInAs({ ...testUser, phone: '+91 98765 43210' });
    let body: unknown;
    server.use(
      http.patch('*/api/v1/users/me', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ user: { ...testUser, name: 'Asha R.', area: 'Pune' } });
      }),
    );
    renderApp('/profile');
    const name = await screen.findByLabelText(/Full name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Asha R.');
    await userEvent.clear(screen.getByLabelText(/Phone/));
    await userEvent.type(screen.getByLabelText(/Area/), 'Pune');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
    expect(body).toEqual({ name: 'Asha R.', phone: null, area: 'Pune' });
    expect(useAuthStore.getState().user?.name).toBe('Asha R.');
  });

  it('validates the phone number and shows server field errors', async () => {
    signInAs();
    server.use(
      http.patch('*/api/v1/users/me', () =>
        envelope('VALIDATION_ERROR', 'Some of the submitted data is invalid.', 400, [
          { path: 'area', message: 'Too long' },
        ]),
      ),
    );
    renderApp('/profile');
    await userEvent.type(await screen.findByLabelText(/Phone/), 'call me');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a valid phone number')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText(/Phone/));
    await userEvent.type(screen.getByLabelText(/Area/), 'Somewhere');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Too long')).toBeInTheDocument();
  });

  it('uploads a new profile photo as multipart and can remove it', async () => {
    signInAs();
    const avatarUrl = 'https://res.cloudinary.com/demo/image/authenticated/s--x--/v1/a.webp';
    let contentType: string | null = null;
    let rawBody = '';
    server.use(
      http.put('*/api/v1/users/me/avatar', async ({ request }) => {
        contentType = request.headers.get('content-type');
        rawBody = await request.text();
        return HttpResponse.json({ user: { ...testUser, avatarUrl } });
      }),
      http.delete('*/api/v1/users/me/avatar', () => HttpResponse.json({ user: testUser })),
    );
    renderApp('/profile');
    const file = new File([new Uint8Array([1, 2, 3])], 'me.png', { type: 'image/png' });
    await userEvent.upload(await screen.findByTestId('avatar-input'), file);

    expect(await screen.findByText('Profile photo updated.')).toBeInTheDocument();
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(rawBody).toContain('name="avatar"; filename="avatar.jpg"');
    expect(rawBody).toContain('Content-Type: image/jpeg');
    expect(useAuthStore.getState().user?.avatarUrl).toBe(avatarUrl);

    await userEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    expect(await screen.findByText('Profile photo removed.')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.avatarUrl).toBeNull();
  });

  it('explains upload problems (not an image, server not configured)', async () => {
    signInAs();
    let uploads = 0;
    server.use(
      http.put('*/api/v1/users/me/avatar', () => {
        uploads += 1;
        return envelope('SERVICE_UNAVAILABLE', 'Photo uploads are not configured on this server yet.', 503);
      }),
    );
    renderApp('/profile');
    const input = await screen.findByTestId('avatar-input');
    await userEvent.upload(input, new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' }), {
      applyAccept: false,
    });
    expect(await screen.findByText(/Choose an image file/)).toBeInTheDocument();
    expect(uploads).toBe(0);

    await userEvent.upload(input, new File([new Uint8Array([1])], 'me.png', { type: 'image/png' }));
    expect(
      await screen.findByText('Photo uploads are not configured on this server yet.'),
    ).toBeInTheDocument();
  });
});

describe('ChangePasswordPage', () => {
  it('changes the password and keeps the user signed in with the new token', async () => {
    signInAs();
    server.use(
      http.post('*/api/v1/users/me/password', () =>
        HttpResponse.json(authResponse({ accessToken: 'after' })),
      ),
    );
    const { router } = renderApp('/settings/password');
    await userEvent.type(await screen.findByLabelText(/Current password/), 'correct horse 42');
    await userEvent.type(screen.getByLabelText(/^New password/), 'brand new secret 7');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'brand new secret 7');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/settings');
    expect(useAuthStore.getState()).toMatchObject({ status: 'authenticated', accessToken: 'after' });
  });

  it('shows a wrong current password on the right field', async () => {
    signInAs();
    server.use(
      http.post('*/api/v1/users/me/password', () =>
        envelope('VALIDATION_ERROR', 'Your current password is incorrect.', 400, [
          { path: 'currentPassword', message: 'Current password is incorrect' },
        ]),
      ),
    );
    renderApp('/settings/password');
    await userEvent.type(await screen.findByLabelText(/Current password/), 'nope nope 1');
    await userEvent.type(screen.getByLabelText(/^New password/), 'brand new secret 7');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'brand new secret 7');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(screen.getByLabelText(/Current password/)).toHaveAttribute('aria-invalid', 'true');
  });
});

const sessions: SessionInfo[] = [
  {
    id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'desktop',
    createdAt: '2026-11-30T10:00:00.000Z',
    lastUsedAt: '2026-12-01T09:00:00.000Z',
    expiresAt: '2026-12-31T09:00:00.000Z',
    current: true,
  },
  {
    id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    browser: 'Safari',
    os: 'iOS',
    deviceType: 'mobile',
    createdAt: '2026-11-20T10:00:00.000Z',
    lastUsedAt: '2026-11-29T09:00:00.000Z',
    expiresAt: '2026-12-29T09:00:00.000Z',
    current: false,
  },
];

describe('SessionsPage', () => {
  it('lists sessions, marks this device and revokes another one', async () => {
    signInAs();
    let list = sessions;
    let revoked: string | undefined;
    server.use(
      http.get('*/api/v1/auth/sessions', () => HttpResponse.json({ sessions: list })),
      http.delete('*/api/v1/auth/sessions/:id', ({ params }) => {
        revoked = String(params.id);
        list = sessions.filter((s) => s.id !== revoked);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/settings/sessions');
    expect(await screen.findByText('2 active sessions')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sign out Safari on iOS (mobile)' }));
    expect(await screen.findByText('1 active session')).toBeInTheDocument();
    expect(revoked).toBe('bbbbbbbbbbbbbbbbbbbbbbbb');
  });

  it('signs out everywhere after confirmation', async () => {
    signInAs();
    let called = false;
    server.use(
      http.get('*/api/v1/auth/sessions', () => HttpResponse.json({ sessions })),
      http.post('*/api/v1/auth/logout-all', () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { router } = renderApp('/settings/sessions');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out everywhere?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(called).toBe(true);
    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      notice: 'You have been signed out on all devices.',
    });
    expect(await screen.findByText('You have been signed out on all devices.')).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    signInAs();
    server.use(
      http.get('*/api/v1/auth/sessions', () => envelope('INTERNAL_ERROR', 'Something went wrong.', 500)),
    );
    renderApp('/settings/sessions');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('DeactivatePage', () => {
  it('requires the confirmation word, asks again, then deactivates and signs out', async () => {
    signInAs();
    let body: unknown;
    server.use(
      http.post('*/api/v1/users/me/deactivate', async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { router } = renderApp('/settings/deactivate');
    await userEvent.type(await screen.findByLabelText(/^Password/), 'correct horse 42');
    await userEvent.type(screen.getByLabelText(/Type DEACTIVATE/), 'deactivate');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    const confirmationInput = screen.getByLabelText(/Type DEACTIVATE/);
    await waitFor(() => expect(confirmationInput).toHaveAttribute('aria-invalid', 'true'));
    expect(confirmationInput).toHaveAccessibleDescription('Type DEACTIVATE to confirm');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText(/Type DEACTIVATE/));
    await userEvent.type(screen.getByLabelText(/Type DEACTIVATE/), 'DEACTIVATE');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate your account?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, deactivate' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(body).toEqual({ password: 'correct horse 42', confirmation: 'DEACTIVATE' });
    expect(useAuthStore.getState().notice).toMatch(/deactivated/);
  });

  it('keeps the user signed in when the password is wrong', async () => {
    signInAs();
    server.use(
      http.post('*/api/v1/users/me/deactivate', () =>
        envelope('VALIDATION_ERROR', 'Your password is incorrect.', 400, [
          { path: 'password', message: 'Password is incorrect' },
        ]),
      ),
    );
    renderApp('/settings/deactivate');
    await userEvent.type(await screen.findByLabelText(/^Password/), 'wrong one 1');
    await userEvent.type(screen.getByLabelText(/Type DEACTIVATE/), 'DEACTIVATE');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, deactivate' }));
    expect(await screen.findByText('Password is incorrect')).toBeInTheDocument();
    expect(useAuthStore.getState().status).toBe('authenticated');
  });
});

describe('SettingsPage', () => {
  it('links to every account page and signs out', async () => {
    signInAs();
    server.use(http.post('*/api/v1/auth/logout', () => new HttpResponse(null, { status: 204 })));
    const { router } = renderApp('/settings');
    for (const name of ['Profile', 'Change password', 'Active sessions', 'Deactivate account']) {
      expect(screen.getAllByRole('link', { name: new RegExp(name) }).length).toBeGreaterThan(0);
    }
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByText('You have signed out.')).toBeInTheDocument();
  });
});
