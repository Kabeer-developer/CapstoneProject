import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { ToastProvider } from '../components';
import { useAuthStore } from '../features/auth/auth-store';

/**
 * Shared providers. Cached server data belongs to the signed-in user, so it is wiped whenever the
 * session ends (sign-out, forced sign-out, or another tab signing out).
 */
export function AppProviders({ queryClient, children }: { queryClient: QueryClient; children: ReactNode }) {
  useEffect(
    () =>
      useAuthStore.subscribe((state, previous) => {
        if (state.status === 'anonymous' && previous.status === 'authenticated') queryClient.clear();
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}
