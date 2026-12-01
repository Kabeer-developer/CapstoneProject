import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { ADMIN_ROLES } from '@medicycle/shared';
import { ErrorState, LoadingState, Page } from '../../components';
import { useAuthStore } from './auth-store';
import { loginPathFor, safeNextPath } from './redirects';

function FullPageLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <LoadingState label="Restoring your session…" />
    </div>
  );
}

/** Protected area: waits for session restore, then sends signed-out visitors to sign in. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === 'loading') return <FullPageLoading />;
  if (status === 'anonymous') {
    const target = location.pathname === '/' ? '/welcome' : loginPathFor(location.pathname, location.search);
    return <Navigate to={target} replace />;
  }
  return children ?? <Outlet />;
}

/** Sign-in/sign-up pages: signed-in users continue to where they were going. */
export function GuestOnly({ children }: { children?: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const [params] = useSearchParams();
  if (status === 'loading') return <FullPageLoading />;
  if (status === 'authenticated') return <Navigate to={safeNextPath(params.get('next'))} replace />;
  return children ?? <Outlet />;
}

/** Administrator-only pages. The server enforces the same rule; this only avoids a dead-end UI. */
export function RequireAdmin({ children }: { children?: ReactNode }) {
  const role = useAuthStore((state) => state.user?.role);
  if (!role || !ADMIN_ROLES.includes(role)) {
    return (
      <Page title="Not available">
        <ErrorState
          title="You don't have access to this page"
          message="This area is only for MediCycle administrators."
        />
      </Page>
    );
  }
  return children ?? <Outlet />;
}
