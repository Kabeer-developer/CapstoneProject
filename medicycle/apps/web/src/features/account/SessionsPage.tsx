import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { SessionInfo } from '@medicycle/shared';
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
  useToast,
} from '../../components';
import { fetchSessions, logoutAllRequest, revokeSessionRequest } from '../auth/auth-api';
import { endSession, signOut } from '../auth/session';

const SESSIONS_QUERY_KEY = ['auth', 'sessions'] as const;

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function deviceLabel(session: SessionInfo): string {
  const kind = session.deviceType === 'unknown' ? 'device' : session.deviceType;
  return `${session.browser} on ${session.os} (${kind})`;
}

function SessionRow({ session }: { session: SessionInfo }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const revoke = useMutation({
    mutationFn: () => revokeSessionRequest(session.id),
    onSuccess: async () => {
      toast.show({ message: 'Signed out of that device.', variant: 'success' });
      await queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
    onError: (error) => toast.show({ message: toApiError(error).message, variant: 'error' }),
  });

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <p className="font-medium text-ink">
          {deviceLabel(session)}
          {session.current && (
            <>
              {' '}
              <span className="ml-1 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary-hover">
                This device
              </span>
            </>
          )}
        </p>
        <p className="text-sm text-ink-muted">
          Signed in {dateFormat.format(new Date(session.createdAt))} · Last active{' '}
          {dateFormat.format(new Date(session.lastUsedAt))}
        </p>
      </div>
      {session.current ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={async () => {
            await signOut('You have signed out.');
            navigate('/login', { replace: true });
          }}
        >
          Sign out
        </Button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          loading={revoke.isPending}
          onClick={() => revoke.mutate()}
          aria-label={`Sign out ${deviceLabel(session)}`}
        >
          Sign out
        </Button>
      )}
    </li>
  );
}

export function SessionsPage() {
  const navigate = useNavigate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const query = useQuery({ queryKey: SESSIONS_QUERY_KEY, queryFn: fetchSessions });
  const logoutAll = useMutation({
    mutationFn: logoutAllRequest,
    onSuccess: () => {
      endSession('You have been signed out on all devices.');
      navigate('/login', { replace: true });
    },
  });

  let content;
  if (query.isPending) content = <LoadingState label="Loading your sessions…" />;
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
  } else if (query.data.length === 0) {
    content = <EmptyState title="No active sessions" description="Sign in again to start a new session." />;
  } else {
    content = (
      <Card title={`${query.data.length} active session${query.data.length === 1 ? '' : 's'}`}>
        <ul className="divide-y divide-border">
          {query.data.map((session) => (
            <SessionRow key={session.id} session={session} />
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <Page
      title="Active sessions"
      description="Places where your account is signed in. Sign out of anything you don't recognise."
      actions={
        <Button variant="danger" onClick={() => setConfirmOpen(true)}>
          Sign out everywhere
        </Button>
      }
    >
      {content}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Sign out everywhere?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={logoutAll.isPending} onClick={() => logoutAll.mutate()}>
              Sign out everywhere
            </Button>
          </>
        }
      >
        <p>You will be signed out on every device, including this one.</p>
        {logoutAll.isError && (
          <Banner variant="error" className="mt-3">
            {toApiError(logoutAll.error).message}
          </Banner>
        )}
      </Modal>
    </Page>
  );
}
