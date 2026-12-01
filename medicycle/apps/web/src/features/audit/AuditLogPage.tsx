import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  AUDIT_ACTION_NAMES,
  AUDIT_SEVERITIES,
  type AuditEventView,
  type AuditSeverity,
  type AuditUserRef,
} from '@medicycle/shared';
import { toApiError } from '../../api/client';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Page,
  TextField,
} from '../../components';
import { cn } from '../../components/cn';
import { fetchAuditEvents, verifyAuditChain, type AuditFilters } from './audit-api';
import { ACTION_LABELS, actionLabel, dateTimeFormat } from './labels';
import { LoadMore } from './LoadMore';
import { SeverityBadge } from './SeverityBadge';

function filtersFrom(params: URLSearchParams): AuditFilters {
  return {
    user: params.get('user') ?? undefined,
    action: params.get('action') ?? undefined,
    severity: params.getAll('severity'),
    from: params.get('from') ?? undefined,
    to: params.get('to') ?? undefined,
  };
}

function userLabel(user: AuditUserRef | null): string {
  if (!user) return 'Not signed in (or system)';
  if (user.name && user.email) return `${user.name} (${user.email})`;
  return user.email ?? user.name ?? `Deleted user ${user.id}`;
}

function FilterForm({
  initial,
  onApply,
}: {
  initial: AuditFilters;
  onApply: (filters: AuditFilters) => void;
}) {
  const [user, setUser] = useState(initial.user ?? '');
  const [action, setAction] = useState(initial.action ?? '');
  const [severity, setSeverity] = useState<string[]>(initial.severity ?? []);
  const [from, setFrom] = useState(initial.from ?? '');
  const [to, setTo] = useState(initial.to ?? '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onApply({
      user: user.trim() || undefined,
      action: action || undefined,
      severity,
      from: from || undefined,
      to: to || undefined,
    });
  };

  const reset = () => {
    setUser('');
    setAction('');
    setSeverity([]);
    setFrom('');
    setTo('');
    onApply({});
  };

  return (
    <Card title="Filters">
      <form className="flex flex-col gap-4" onSubmit={submit} aria-label="Audit log filters">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="User email"
            type="search"
            value={user}
            onChange={(e) => setUser(e.target.value)}
            hint="Shows events the user performed or that affected them."
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="audit-action" className="font-medium text-ink">
              Action
            </label>
            <select
              id="audit-action"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="min-h-11 rounded-lg border border-border bg-surface px-3 text-base text-ink"
            >
              <option value="">All actions</option>
              {AUDIT_ACTION_NAMES.map((name) => (
                <option key={name} value={name}>
                  {ACTION_LABELS[name]}
                </option>
              ))}
            </select>
          </div>
          <TextField
            label="From (UTC date)"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To (UTC date)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <fieldset>
          <legend className="mb-2 font-medium text-ink">Severity</legend>
          <div className="flex flex-wrap gap-2">
            {AUDIT_SEVERITIES.map((level) => {
              const active = severity.includes(level);
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setSeverity((current) =>
                      active ? current.filter((s) => s !== level) : [...current, level],
                    )
                  }
                  className={cn(
                    'min-h-9 rounded-full border px-3 text-sm font-medium',
                    active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-border bg-surface text-ink',
                  )}
                >
                  {level.charAt(0) + level.slice(1).toLowerCase()}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">Apply filters</Button>
          <Button type="button" variant="ghost" onClick={reset}>
            Reset
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 border-b border-border py-2 last:border-0 sm:grid-cols-3">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="break-all text-ink sm:col-span-2">{value}</dd>
    </div>
  );
}

function EventDetail({ event, onClose }: { event: AuditEventView | null; onClose: () => void }) {
  return (
    <Modal
      open={event !== null}
      onClose={onClose}
      title={event ? actionLabel(event.action, event.outcome) : ''}
    >
      {event && (
        <dl>
          <DetailRow label="When" value={dateTimeFormat.format(new Date(event.at))} />
          <DetailRow label="Severity" value={event.severity} />
          <DetailRow label="Outcome" value={event.outcome} />
          <DetailRow label="Action code" value={event.action} />
          <DetailRow
            label="Actor"
            value={`${userLabel(event.actor)}${event.actorRole ? ` · ${event.actorRole}` : ''}`}
          />
          <DetailRow label="Affected user" value={userLabel(event.subject)} />
          {event.entityType && (
            <DetailRow label="Entity" value={`${event.entityType} ${event.entityId ?? ''}`} />
          )}
          {event.device && (
            <DetailRow
              label="Device"
              value={`${event.device.browser} on ${event.device.os} (${event.device.deviceType})`}
            />
          )}
          {event.ipHash && <DetailRow label="IP fingerprint" value={event.ipHash} />}
          {event.requestId && <DetailRow label="Request ID" value={event.requestId} />}
          <DetailRow label="Sequence" value={String(event.seq)} />
          <DetailRow label="Hash" value={event.hash} />
          <div className="py-2">
            <dt className="text-sm text-ink-muted">Details</dt>
            <dd>
              <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-muted p-3 text-sm text-ink">
                {JSON.stringify(event.metadata, null, 2)}
              </pre>
            </dd>
          </div>
        </dl>
      )}
    </Modal>
  );
}

function VerifyPanel() {
  const verify = useMutation({ mutationFn: verifyAuditChain });
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}>
          Verify integrity
        </Button>
      </div>
      {verify.isSuccess &&
        (verify.data.ok ? (
          <Banner variant="success" title="Audit log intact">
            Checked {verify.data.checked} events; every event links to the one before it and none were
            changed.
          </Banner>
        ) : (
          <Banner variant="error" title="Tampering detected">
            {verify.data.reason} (sequence {verify.data.brokenAtSeq}). Treat this as a security incident.
          </Banner>
        ))}
      {verify.isError && <Banner variant="error">{toApiError(verify.error).message}</Banner>}
    </div>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const filters = filtersFrom(params);
  const [selected, setSelected] = useState<AuditEventView | null>(null);

  const query = useInfiniteQuery({
    queryKey: ['admin', 'audit-events', filters],
    queryFn: ({ pageParam }) => fetchAuditEvents(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const apply = (next: AuditFilters) => {
    const search = new URLSearchParams();
    if (next.user) search.set('user', next.user);
    if (next.action) search.set('action', next.action);
    for (const level of next.severity ?? []) search.append('severity', level);
    if (next.from) search.set('from', next.from);
    if (next.to) search.set('to', next.to);
    setParams(search);
  };

  const events = query.data?.pages.flatMap((page) => page.events) ?? [];

  let content;
  if (query.isPending) content = <LoadingState label="Loading audit events…" />;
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
  } else if (events.length === 0) {
    content = (
      <EmptyState
        title="No events match these filters"
        description="Try a wider date range or fewer filters."
      />
    );
  } else {
    content = (
      <Card title="Events" description="Newest first. Select an event to see all details.">
        <ul className="divide-y divide-border">
          {events.map((event) => (
            <li key={event.id}>
              <button
                type="button"
                onClick={() => setSelected(event)}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-3 text-left hover:bg-muted sm:px-2"
              >
                <SeverityBadge severity={event.severity as AuditSeverity} />
                <span className="font-medium text-ink">{actionLabel(event.action, event.outcome)}</span>
                <span className="text-sm text-ink-muted">
                  {userLabel(event.subject ?? event.actor)} · {dateTimeFormat.format(new Date(event.at))}
                </span>
              </button>
            </li>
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
      title="Audit log"
      description="Tamper-evident record of sign-ins, security changes and administrator actions."
      actions={<VerifyPanel />}
    >
      <FilterForm key={params.toString()} initial={filters} onApply={apply} />
      {content}
      <EventDetail event={selected} onClose={() => setSelected(null)} />
    </Page>
  );
}
