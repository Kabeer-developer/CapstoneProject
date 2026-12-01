import { Link } from 'react-router';
import { Card, Page } from '../../components';
import { useAuthStore } from '../auth/auth-store';
import { roleLabel } from './roles';

const NEXT_UP = [
  { to: '/inventory', label: 'Inventory', text: 'Add and track your medicines (Module 3).' },
  { to: '/marketplace', label: 'Marketplace', text: 'Donate eligible medicines safely (Module 11).' },
  { to: '/notifications', label: 'Notifications', text: 'Expiry and donation alerts (Module 5).' },
];

export function HomePage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  const firstName = user.name.split(/\s+/)[0] ?? user.name;

  return (
    <Page title={`Hi, ${firstName}`} description="Welcome to MediCycle AI.">
      <Card title="Your account">
        <dl className="grid gap-2 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-ink-muted">Email</dt>
            <dd className="font-medium text-ink">{user.email}</dd>
          </div>
          <div>
            <dt className="text-sm text-ink-muted">Role</dt>
            <dd className="font-medium text-ink">{roleLabel(user.role)}</dd>
          </div>
        </dl>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          <Link to="/profile" className="font-medium text-primary underline underline-offset-2">
            Edit profile
          </Link>
          <Link to="/settings" className="font-medium text-primary underline underline-offset-2">
            Security settings
          </Link>
        </p>
      </Card>
      <Card title="Coming next">
        <ul className="flex flex-col gap-2">
          {NEXT_UP.map((item) => (
            <li key={item.to}>
              <Link to={item.to} className="font-medium text-primary underline underline-offset-2">
                {item.label}
              </Link>{' '}
              <span className="text-ink-muted">- {item.text}</span>
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  );
}
