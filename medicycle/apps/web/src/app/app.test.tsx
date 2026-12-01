import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signInAs, signedOut } from '../test/app';
import { server } from '../test/server';
import { ErrorBoundary } from './ErrorBoundary';

describe('route guards', () => {
  it('shows a restoring state while the session is being restored', () => {
    renderApp('/');
    expect(screen.getByRole('status')).toHaveTextContent('Restoring your session');
  });

  it('sends signed-out visitors from / to the welcome page', async () => {
    signedOut();
    const { router } = renderApp('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Welcome to MediCycle AI' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/welcome');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
  });

  it('sends signed-out visitors from a protected page to sign in, remembering where they were going', async () => {
    signedOut();
    const { router } = renderApp('/settings/sessions');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/settings/sessions')}`);
  });

  it('sends signed-in users away from sign-in pages to a safe next path', async () => {
    signInAs();
    const { router } = renderApp(`/login?next=${encodeURIComponent('/settings')}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/settings');

    signInAs();
    const second = renderApp(`/register?next=${encodeURIComponent('https://evil.example')}`);
    expect(await screen.findAllByRole('heading', { level: 1, name: /Hi, Asha/ })).not.toHaveLength(0);
    expect(second.router.state.location.pathname).toBe('/');
  });

  it('moves to sign in with the reason when the session is ended elsewhere', async () => {
    signInAs();
    const { router } = renderApp('/profile');
    expect(await screen.findByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
    signedOut('This account has been suspended.');
    expect(await screen.findByText('This account has been suspended.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });
});

describe('app shell', () => {
  it('shows the five main tabs and the home greeting', async () => {
    signInAs();
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Hi, Asha' })).toBeInTheDocument();
    for (const name of ['Home', 'Inventory', 'Marketplace', 'Notifications', 'Profile']) {
      expect(screen.getAllByRole('link', { name: new RegExp(`^${name}$`) }).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });

  it('shows "coming in Module N" for tabs that are not built yet', async () => {
    signInAs();
    renderApp('/');
    await userEvent.click((await screen.findAllByRole('link', { name: /^Inventory$/ }))[0]!);
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
    expect(screen.getByText('Coming in Module 3')).toBeInTheDocument();
  });

  it('shows a not found page with a way home', async () => {
    signedOut();
    renderApp('/no/such/page');
    expect(await screen.findByRole('heading', { name: "We couldn't find that page" })).toBeInTheDocument();
  });

  it('keeps the dev diagnostics page reachable', async () => {
    signedOut();
    server.use(http.get('*/health/ready', () => HttpResponse.json({}, { status: 500 })));
    renderApp('/debug');
    expect(await screen.findByRole('heading', { level: 1, name: 'System status' })).toBeInTheDocument();
  });
});

function Bomb({ explode }: { explode: boolean }) {
  if (explode) throw new Error('render failure');
  return <p>Recovered content</p>;
}

function BoundaryHarness() {
  const [explode, setExplode] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setExplode(false)}>
        Fix
      </button>
      <ErrorBoundary>
        <Bomb explode={explode} />
      </ErrorBoundary>
    </>
  );
}

describe('ErrorBoundary', () => {
  it('shows a recoverable error screen instead of a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<BoundaryHarness />);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Fix' }));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Recovered content')).toBeInTheDocument();
  });
});
