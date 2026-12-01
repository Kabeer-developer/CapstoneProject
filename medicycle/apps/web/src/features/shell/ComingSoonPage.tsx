import { Link } from 'react-router';
import { EmptyState, Page } from '../../components';

export interface ComingSoonPageProps {
  title: string;
  module: number;
  description: string;
}

/** Placeholder for a main tab whose feature module has not been built yet. */
export function ComingSoonPage({ title, module, description }: ComingSoonPageProps) {
  return (
    <Page title={title}>
      <EmptyState
        title={`Coming in Module ${module}`}
        description={description}
        action={
          <Link to="/" className="font-medium text-primary underline underline-offset-2">
            Back to home
          </Link>
        }
      />
    </Page>
  );
}
