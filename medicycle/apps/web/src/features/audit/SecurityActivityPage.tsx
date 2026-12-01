import { useInfiniteQuery } from '@tanstack/react-query';
import type { SecurityActivityItem } from '@medicycle/shared';
import { toApiError } from '../../api/client';
import { Card, EmptyState, ErrorState, LinkButton, LoadingState, Page } from '../../components';
import { fetchSecurityActivity } from './audit-api';
import { actionLabel, dateTimeFormat } from './labels';
import { LoadMore } from './LoadMore';

const NEEDS_ATTENTION = new Set(['HIGH', 'CRITICAL']);

function ActivityRow({ item }: { item: SecurityActivityItem }) {
  const alert = NEEDS_ATTENTION.has(item.severity);
  return (
    <li className="flex flex-col gap-0.5 py-3">
      <p className={alert ? 'font-semibold text-danger' : 'font-medium text-ink'}>
        {alert && <span className="sr-only">Important: </span>}
        {actionLabel(item.action, item.outcome)}
        {item.byAdministrator && <span className="font-normal text-ink-muted"> · by an administrator</span>}
      </p>
      <p className="text-sm text-ink-muted">
        {dateTimeFormat.format(new Date(item.at))}
        {item.device && ` · ${item.device.browser} on ${item.device.os}`}
      </p>
    </li>
  );
}

export function SecurityActivityPage() {
  const query = useInfiniteQuery({
    queryKey: ['me', 'security-activity'],
    queryFn: ({ pageParam }) => fetchSecurityActivity(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = query.data?.pages.flatMap((page) => page.events) ?? [];

  let content;
  if (query.isPending) content = <LoadingState label="Loading your security activity…" />;
  else if (query.isError) {
    const error = toApiError(query.error);
    content = (
      <ErrorState
        message={error.message}
        requestId={error.requestId}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else if (items.length === 0) {
    content = (
      <EmptyState title="No security activity yet" description="Sign-ins and security changes appear here." />
    );
  } else {
    content = (
      <Card>
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <ActivityRow key={item.id} item={item} />
          ))}
        </ul>
        <LoadMore
          hasMore={Boolean(query.hasNextPage)}
          loading={query.isFetchingNextPage}
          onLoadMore={() => void query.fetchNextPage()}
        />
      </Card>
    );
  }

  return (
    <Page
      title="Security activity"
      description="Recent sign-ins and security changes on your account. If something looks unfamiliar, change your password and sign out everywhere."
      actions={
        <LinkButton to="/settings/sessions" variant="secondary">
          Manage sessions
        </LinkButton>
      }
    >
      {content}
    </Page>
  );
}
