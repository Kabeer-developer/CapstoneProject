import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ADMIN_ROLES } from '@medicycle/shared';
import { Button, Card, Page } from '../../components';
import { useAuthStore } from '../auth/auth-store';
import { signOut } from '../auth/session';

const LINKS = [
  { to: '/profile', label: 'Profile', description: 'Name, photo, phone and area.' },
  { to: '/settings/password', label: 'Change password', description: 'Signs you out on your other devices.' },
  {
    to: '/settings/sessions',
    label: 'Active sessions',
    description: 'See where you are signed in and sign out remotely.',
  },
  {
    to: '/settings/security',
    label: 'Security activity',
    description: 'Recent sign-ins, failed attempts and security changes.',
  },
  { to: '/settings/deactivate', label: 'Deactivate account', description: 'Stop using MediCycle.' },
];

const ADMIN_LINKS = [
  {
    to: '/admin/audit',
    label: 'Audit log',
    description: 'Tamper-evident record of security events and administrator actions.',
  },
];

function LinkList({ links }: { links: typeof LINKS }) {
  return (
    <ul className="divide-y divide-border">
      {links.map((link) => (
        <li key={link.to}>
          <Link to={link.to} className="flex flex-col py-3 hover:bg-muted focus-visible:bg-muted sm:px-2">
            <span className="font-medium text-primary">{link.label}</span>
            <span className="text-sm text-ink-muted">{link.description}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function SettingsPage() {
  const navigate = useNavigate();
  const role = useAuthStore((state) => state.user?.role);
  const [signingOut, setSigningOut] = useState(false);

  return (
    <Page title="Settings">
      <Card title="Account and security">
        <LinkList links={LINKS} />
      </Card>
      {role && ADMIN_ROLES.includes(role) && (
        <Card title="Administration">
          <LinkList links={ADMIN_LINKS} />
        </Card>
      )}
      <div>
        <Button
          variant="secondary"
          loading={signingOut}
          onClick={async () => {
            setSigningOut(true);
            await signOut('You have signed out.');
            navigate('/login', { replace: true });
          }}
        >
          Sign out
        </Button>
      </div>
    </Page>
  );
}
