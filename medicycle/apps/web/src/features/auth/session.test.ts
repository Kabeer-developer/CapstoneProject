import { http, HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '../../api/client';
import { authResponse, signInAs } from '../../test/app';
import { server } from '../../test/server';
import { useAuthStore } from './auth-store';
import { safeNextPath } from './redirects';
import { installAuth, refreshSession, restoreSession, signOut } from './session';

const envelope = (code: string, message: string, status: number) =>
  HttpResponse.json({ error: { code, message, requestId: 'req-1' } }, { status });

let uninstall: () => void;
beforeEach(() => {
  uninstall = installAuth();
});
afterEach(() => uninstall());

describe('restoreSession', () => {
  it('restores the session from the refresh cookie', async () => {
    server.use(
      http.post('*/api/v1/auth/refresh', () => HttpResponse.json(authResponse({ accessToken: 'restored' }))),
    );
    await restoreSession();
    expect(useAuthStore.getState()).toMatchObject({ status: 'authenticated', accessToken: 'restored' });
  });

  it('shows the signed-out UI silently when there is no valid session', async () => {
    server.use(http.post('*/api/v1/auth/refresh', () => envelope('SESSION_EXPIRED', 'Session ended.', 401)));
    await restoreSession();
    expect(useAuthStore.getState()).toMatchObject({ status: 'anonymous', notice: null });
  });

  it('explains when the account was suspended', async () => {
    server.use(
      http.post('*/api/v1/auth/refresh', () =>
        envelope('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403),
      ),
    );
    await restoreSession();
    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      notice: 'This account has been suspended.',
    });
  });

  it('keeps going when the server is unreachable', async () => {
    server.use(http.post('*/api/v1/auth/refresh', () => HttpResponse.error()));
    await restoreSession();
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().notice).toMatch(/could not reach the server/);
  });
});

describe('automatic token refresh', () => {
  it('refreshes once on a 401 and replays the request with the new token', async () => {
    signInAs(undefined, 'stale-token');
    const seen: Array<string | null> = [];
    server.use(
      http.get('*/api/v1/users/me', ({ request }) => {
        const auth = request.headers.get('authorization');
        seen.push(auth);
        return auth === 'Bearer fresh-token'
          ? HttpResponse.json({ ok: true })
          : envelope('UNAUTHORIZED', 'Please sign in to continue.', 401);
      }),
      http.post('*/api/v1/auth/refresh', ({ request }) => {
        expect(request.headers.get('x-requested-with')).toBe('XMLHttpRequest');
        expect(request.headers.get('authorization')).toBeNull();
        return HttpResponse.json(authResponse({ accessToken: 'fresh-token' }));
      }),
    );
    const res = await apiClient.get('/users/me');
    expect(res.data).toEqual({ ok: true });
    expect(seen).toEqual(['Bearer stale-token', 'Bearer fresh-token']);
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
  });

  it('shares one refresh between concurrent requests', async () => {
    signInAs(undefined, 'stale-token');
    let refreshCalls = 0;
    server.use(
      http.get('*/api/v1/things/:id', ({ request }) =>
        request.headers.get('authorization') === 'Bearer fresh-token'
          ? HttpResponse.json({ ok: true })
          : envelope('UNAUTHORIZED', 'Please sign in to continue.', 401),
      ),
      http.post('*/api/v1/auth/refresh', async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return HttpResponse.json(authResponse({ accessToken: 'fresh-token' }));
      }),
    );
    await Promise.all([apiClient.get('/things/1'), apiClient.get('/things/2'), apiClient.get('/things/3')]);
    expect(refreshCalls).toBe(1);
  });

  it('signs out with a clear message when the refresh fails', async () => {
    signInAs(undefined, 'stale-token');
    server.use(
      http.get('*/api/v1/users/me', () => envelope('UNAUTHORIZED', 'Please sign in to continue.', 401)),
      http.post('*/api/v1/auth/refresh', () => envelope('SESSION_EXPIRED', 'Your session has ended.', 401)),
    );
    await expect(apiClient.get('/users/me')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      accessToken: null,
      notice: 'Your session has ended. Please sign in again.',
    });
  });

  it('does not sign out when the refresh fails because the network is down', async () => {
    signInAs(undefined, 'stale-token');
    server.use(
      http.get('*/api/v1/users/me', () => envelope('UNAUTHORIZED', 'Please sign in to continue.', 401)),
      http.post('*/api/v1/auth/refresh', () => HttpResponse.error()),
    );
    await expect(apiClient.get('/users/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('forces sign-out with the server message when the account is suspended or deactivated', async () => {
    signInAs();
    server.use(
      http.get('*/api/v1/users/me', () =>
        envelope('ACCOUNT_DEACTIVATED', 'This account has been deactivated.', 403),
      ),
    );
    await expect(apiClient.get('/users/me')).rejects.toMatchObject({ code: 'ACCOUNT_DEACTIVATED' });
    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      notice: 'This account has been deactivated.',
    });
  });

  it('never retries the refresh endpoint itself', async () => {
    signInAs();
    let calls = 0;
    server.use(
      http.post('*/api/v1/auth/refresh', () => {
        calls += 1;
        return envelope('UNAUTHORIZED', 'nope', 401);
      }),
    );
    await expect(refreshSession()).rejects.toBeTruthy();
    expect(calls).toBe(1);
  });
});

describe('signOut', () => {
  it('revokes the session on the server and clears local state', async () => {
    signInAs();
    let called = false;
    server.use(
      http.post('*/api/v1/auth/logout', () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await signOut('You have signed out.');
    expect(called).toBe(true);
    expect(useAuthStore.getState()).toMatchObject({ status: 'anonymous', notice: 'You have signed out.' });
  });

  it('still signs out locally when the server cannot be reached', async () => {
    signInAs();
    server.use(http.post('*/api/v1/auth/logout', () => HttpResponse.error()));
    await signOut();
    expect(useAuthStore.getState().status).toBe('anonymous');
  });
});

describe('safeNextPath', () => {
  it.each([
    ['/settings', '/settings'],
    ['/settings/sessions?tab=1#x', '/settings/sessions?tab=1#x'],
    [null, '/'],
    ['', '/'],
    ['https://evil.example/phish', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['javascript:alert(1)', '/'],
    ['settings', '/'],
    ['/ok\nnope', '/'],
  ])('maps %s to %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});
