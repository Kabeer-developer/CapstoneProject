import { Link, NavLink, Outlet } from 'react-router';
import { ADMIN_ROLES } from '@medicycle/shared';
import { cn } from '../../components/cn';
import { InstallPrompt } from '../../pwa/InstallPrompt';
import { UpdatePrompt } from '../../pwa/UpdatePrompt';
import { Avatar } from '../account/Avatar';
import { useAuthStore } from '../auth/auth-store';
import {
  BellIcon,
  HomeIcon,
  InventoryIcon,
  MarketplaceIcon,
  SettingsIcon,
  ShieldIcon,
  UserIcon,
} from './icons';

const MAIN_TABS = [
  { to: '/', label: 'Home', icon: HomeIcon, end: true },
  { to: '/inventory', label: 'Inventory', icon: InventoryIcon, end: false },
  { to: '/marketplace', label: 'Marketplace', icon: MarketplaceIcon, end: false },
  { to: '/notifications', label: 'Notifications', icon: BellIcon, end: false },
  { to: '/profile', label: 'Profile', icon: UserIcon, end: false },
] as const;

function SkipLink() {
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
    >
      Skip to main content
    </a>
  );
}

/** Signed-in layout: side navigation on wide screens, bottom tab bar on phones. */
export function AppShell() {
  const user = useAuthStore((state) => state.user);

  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="flex items-center justify-between gap-2 px-4 py-2 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-primary">
            <img src="/favicon.svg" alt="" className="size-8" />
            MediCycle AI
          </Link>
          <div className="flex items-center gap-1">
            <NavLink
              to="/settings"
              aria-label="Settings"
              className={({ isActive }) =>
                cn(
                  'rounded-full p-2',
                  isActive ? 'bg-primary-soft text-primary-hover' : 'text-ink-muted hover:bg-muted',
                )
              }
            >
              <SettingsIcon />
            </NavLink>
            {user && (
              <Link to="/profile" aria-label={`Your profile (${user.name})`} className="rounded-full">
                <Avatar user={user} size="sm" />
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <nav aria-label="Main" className="hidden w-56 shrink-0 border-r border-border bg-surface md:block">
          <ul className="sticky top-14 flex flex-col gap-1 p-3">
            {MAIN_TABS.map(({ to, label, icon: TabIcon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 font-medium',
                      isActive
                        ? 'bg-primary-soft text-primary-hover'
                        : 'text-ink-muted hover:bg-muted hover:text-ink',
                    )
                  }
                >
                  <TabIcon />
                  {label}
                </NavLink>
              </li>
            ))}
            {user && ADMIN_ROLES.includes(user.role) && (
              <li className="mt-3 border-t border-border pt-3">
                <NavLink
                  to="/admin/audit"
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 font-medium',
                      isActive
                        ? 'bg-primary-soft text-primary-hover'
                        : 'text-ink-muted hover:bg-muted hover:text-ink',
                    )
                  }
                >
                  <ShieldIcon />
                  Audit log
                </NavLink>
              </li>
            )}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <UpdatePrompt />
          <InstallPrompt />
          <main id="main-content" tabIndex={-1} className="flex-1 pb-20 focus:outline-none md:pb-0">
            <Outlet />
          </main>
        </div>
      </div>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-cols-5">
          {MAIN_TABS.map(({ to, label, icon: TabIcon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium',
                    isActive ? 'text-primary' : 'text-ink-muted',
                  )
                }
              >
                <TabIcon />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/** Layout for public pages (welcome, sign-in, sign-up, help). */
export function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <Link to="/welcome" className="flex items-center gap-2 text-lg font-bold text-primary">
            <img src="/favicon.svg" alt="" className="size-8" />
            MediCycle AI
          </Link>
          <nav aria-label="Account">
            <ul className="flex gap-1">
              <li>
                <NavLink
                  to="/login"
                  className="rounded-md px-3 py-2 text-sm font-medium text-ink-muted hover:bg-muted hover:text-ink"
                >
                  Sign in
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/register"
                  className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover"
                >
                  Create account
                </NavLink>
              </li>
            </ul>
          </nav>
        </div>
      </header>
      <UpdatePrompt />
      <InstallPrompt />
      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <Outlet />
      </main>
      <footer className="border-t border-border bg-surface px-4 py-4 text-center text-sm text-ink-muted">
        Pilot / test build. Not for real medicine donations yet.
      </footer>
    </div>
  );
}
