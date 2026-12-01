import { isRouteErrorResponse, useRouteError } from 'react-router';
import { ErrorState, Page } from '../components';

export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : 'This page failed to load. Please try again.';
  return (
    <Page title="Something went wrong">
      <ErrorState message={message} onRetry={() => window.location.reload()} />
    </Page>
  );
}
