import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import type { AuthResponse, PublicUser } from '@medicycle/shared';
import { AppProviders } from '../app/AppProviders';
import { buildRoutes } from '../app/router';
import { useAuthStore } from '../features/auth/auth-store';

export const testUser: PublicUser = {
  id: '507f1f77bcf86cd799439011',
  name: 'Asha Rao',
  email: 'asha@example.test',
  role: 'USER',
  status: 'active',
  phone: null,
  area: null,
  avatarUrl: null,
  createdAt: '2026-11-01T10:00:00.000Z',
};

export function authResponse(overrides: Partial<AuthResponse> = {}): AuthResponse {
  return {
    accessToken: 'access-token-1',
    accessTokenExpiresAt: '2026-12-01T10:15:00.000Z',
    user: testUser,
    ...overrides,
  };
}

export function signInAs(user: PublicUser = testUser, accessToken = 'access-token-1'): void {
  useAuthStore.setState({ status: 'authenticated', user, accessToken, notice: null });
}

export function signedOut(notice: string | null = null): void {
  useAuthStore.setState({ status: 'anonymous', user: null, accessToken: null, notice });
}

/** Renders the real route tree at `path`. */
export function renderApp(path: string) {
  const router = createMemoryRouter(buildRoutes(true), { initialEntries: [path] });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...view, router, queryClient };
}
