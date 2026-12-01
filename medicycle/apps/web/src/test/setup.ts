import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
// Keep this file's imports minimal: anything imported here is loaded before test files can vi.mock it.
import { useAuthStore } from '../features/auth/auth-store';
import { server } from './server';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  useAuthStore.setState({ status: 'loading', user: null, accessToken: null, notice: null });
});
afterAll(() => server.close());
