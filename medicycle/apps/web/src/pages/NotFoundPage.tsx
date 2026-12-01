import { Link } from 'react-router';
import { EmptyState, Page } from '../components';

export function NotFoundPage() {
  return (
    <Page title="Page not found">
      <EmptyState
        title="We couldn't find that page"
        description="The link may be broken or the page may have moved."
        action={
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 font-medium text-on-primary hover:bg-primary-hover"
          >
            Go to home
          </Link>
        }
      />
    </Page>
  );
}
