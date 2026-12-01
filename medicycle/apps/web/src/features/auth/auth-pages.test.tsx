import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { describe, expect, it } from 'vitest';
import { authResponse, renderApp, signedOut } from '../../test/app';
import { server } from '../../test/server';
import { useAuthStore } from './auth-store';

const envelope = (code: string, message: string, status: number, details?: unknown) =>
  HttpResponse.json({ error: { code, message, details, requestId: 'req-9' } }, { status });

describe('LoginPage', () => {
  it('validates fields before calling the server', async () => {
    signedOut();
    renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
  });

  it('signs in, stores the session in memory and continues to the requested page', async () => {
    signedOut();
    let body: unknown;
    server.use(
      http.post('*/api/v1/auth/login', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(authResponse());
      }),
    );
    const { router } = renderApp(`/login?next=${encodeURIComponent('/settings/sessions')}`);
    await userEvent.type(await screen.findByLabelText(/Email/), '  Asha@Example.test ');
    await userEvent.type(screen.getByLabelText(/Password/), 'correct horse 42');
    server.use(http.get('*/api/v1/auth/sessions', () => HttpResponse.json({ sessions: [] })));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/sessions'));
    expect(body).toEqual({ email: 'asha@example.test', password: 'correct horse 42' });
    expect(useAuthStore.getState()).toMatchObject({ status: 'authenticated', accessToken: 'access-token-1' });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    ['INVALID_CREDENTIALS', 'Email or password is incorrect.', 401],
    ['ACCOUNT_LOCKED', 'Too many failed sign-in attempts. Try again in 15 minutes.', 423],
    ['RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.', 429],
    ['ACCOUNT_SUSPENDED', 'This account has been suspended.', 403],
  ])('shows the server message for %s', async (code, message, status) => {
    signedOut();
    server.use(http.post('*/api/v1/auth/login', () => envelope(code, message, status)));
    renderApp('/login');
    await userEvent.type(await screen.findByLabelText(/Email/), 'asha@example.test');
    await userEvent.type(screen.getByLabelText(/Password/), 'whatever 123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(useAuthStore.getState().status).toBe('anonymous');
  });

  it('shows why the user was signed out, and lets them dismiss it', async () => {
    signedOut('Your session has ended. Please sign in again.');
    renderApp('/login');
    expect(await screen.findByText('Your session has ended. Please sign in again.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Your session has ended/)).not.toBeInTheDocument();
  });

  it('links to help for forgotten passwords', async () => {
    signedOut();
    renderApp('/login');
    await userEvent.click(await screen.findByRole('link', { name: 'Forgot your password?' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Forgot your password?' })).toBeInTheDocument();
  });
});

describe('RegisterPage', () => {
  it('checks password rules and confirmation locally', async () => {
    signedOut();
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText(/Full name/), 'Asha Rao');
    await userEvent.type(screen.getByLabelText(/^Email/), 'asha@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'short');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'different');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Use at least 10 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
  });

  it('puts the duplicate-email error on the email field', async () => {
    signedOut();
    server.use(
      http.post('*/api/v1/auth/register', () =>
        envelope('CONFLICT', 'An account with this email already exists.', 409, [
          { path: 'email', message: 'An account with this email already exists' },
        ]),
      ),
    );
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText(/Full name/), 'Asha Rao');
    await userEvent.type(screen.getByLabelText(/^Email/), 'asha@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'correct horse 42');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'correct horse 42');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('creates the account and lands on home, sending only name, email and password', async () => {
    signedOut();
    let body: unknown;
    server.use(
      http.post('*/api/v1/auth/register', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(authResponse(), { status: 201 });
      }),
    );
    const { router } = renderApp('/register');
    await userEvent.type(await screen.findByLabelText(/Full name/), 'Asha Rao');
    await userEvent.type(screen.getByLabelText(/^Email/), 'asha@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'correct horse 42');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'correct horse 42');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Hi, Asha' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(body).toEqual({ name: 'Asha Rao', email: 'asha@example.test', password: 'correct horse 42' });
  });
});
