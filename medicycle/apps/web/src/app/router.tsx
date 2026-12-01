import { createBrowserRouter, type RouteObject } from 'react-router';
import { ChangePasswordPage } from '../features/account/ChangePasswordPage';
import { DeactivatePage } from '../features/account/DeactivatePage';
import { HomePage } from '../features/account/HomePage';
import { ProfilePage } from '../features/account/ProfilePage';
import { SessionsPage } from '../features/account/SessionsPage';
import { SettingsPage } from '../features/account/SettingsPage';
import { AuditLogPage } from '../features/audit/AuditLogPage';
import { SecurityActivityPage } from '../features/audit/SecurityActivityPage';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { GuestOnly, RequireAdmin, RequireAuth } from '../features/auth/guards';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { WelcomePage } from '../features/auth/WelcomePage';
import { ComingSoonPage } from '../features/shell/ComingSoonPage';
import { AppShell, PublicLayout } from '../features/shell/layouts';
import { DebugPage } from '../pages/DebugPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { DEBUG_ENABLED } from './config';
import { RouteErrorPage } from './RouteErrorPage';

export function buildRoutes(debugEnabled: boolean = DEBUG_ENABLED): RouteObject[] {
  return [
    {
      errorElement: <RouteErrorPage />,
      children: [
        {
          element: <PublicLayout />,
          children: [
            {
              element: <GuestOnly />,
              children: [
                { path: 'welcome', element: <WelcomePage /> },
                { path: 'login', element: <LoginPage /> },
                { path: 'register', element: <RegisterPage /> },
              ],
            },
            { path: 'forgot-password', element: <ForgotPasswordPage /> },
            ...(debugEnabled ? [{ path: 'debug', element: <DebugPage /> }] : []),
          ],
        },
        {
          element: (
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          ),
          children: [
            { index: true, element: <HomePage /> },
            {
              path: 'inventory',
              element: (
                <ComingSoonPage
                  title="Inventory"
                  module={3}
                  description="Add, scan and track your household medicines with expiry dates and photos."
                />
              ),
            },
            {
              path: 'marketplace',
              element: (
                <ComingSoonPage
                  title="Marketplace"
                  module={11}
                  description="Find and donate eligible, unexpired medicines near you through verified listings."
                />
              ),
            },
            {
              path: 'notifications',
              element: (
                <ComingSoonPage
                  title="Notifications"
                  module={5}
                  description="Expiry reminders, donation updates and security alerts will appear here."
                />
              ),
            },
            { path: 'profile', element: <ProfilePage /> },
            { path: 'settings', element: <SettingsPage /> },
            { path: 'settings/password', element: <ChangePasswordPage /> },
            { path: 'settings/sessions', element: <SessionsPage /> },
            { path: 'settings/deactivate', element: <DeactivatePage /> },
            { path: 'settings/security', element: <SecurityActivityPage /> },
            {
              path: 'admin/audit',
              element: (
                <RequireAdmin>
                  <AuditLogPage />
                </RequireAdmin>
              ),
            },
          ],
        },
        {
          element: <PublicLayout />,
          children: [{ path: '*', element: <NotFoundPage /> }],
        },
      ],
    },
  ];
}

export function createAppRouter() {
  return createBrowserRouter(buildRoutes());
}
