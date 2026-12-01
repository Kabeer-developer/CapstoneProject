import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { API_BASE_URL, toApiError } from '../api/client';
import { fetchReadiness } from '../api/health';
import {
  Banner,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Modal,
  Page,
  TextField,
  useToast,
} from '../components';

const READINESS_QUERY_KEY = ['health', 'ready'] as const;

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-border py-2 last:border-0">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}

function HealthPanel() {
  const query = useQuery({
    queryKey: READINESS_QUERY_KEY,
    queryFn: ({ signal }) => fetchReadiness(signal),
    refetchInterval: 15_000,
    staleTime: 0,
  });

  if (query.isPending) return <LoadingState label="Checking the backend…" />;

  if (query.isError) {
    const error = toApiError(query.error);
    return (
      <ErrorState
        title="Cannot reach the backend"
        message={error.message}
        requestId={error.requestId}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const health = query.data;
  const ready = health.status === 'ready';

  return (
    <Card
      title="Backend health"
      actions={
        <Button size="sm" variant="secondary" onClick={() => void query.refetch()} loading={query.isFetching}>
          Check again
        </Button>
      }
    >
      <Banner
        variant={ready ? 'success' : 'warning'}
        title={ready ? 'All systems ready' : 'Backend is not ready'}
      >
        {ready
          ? 'The API is running and connected to MongoDB.'
          : 'The API is running but cannot reach MongoDB. Start the database and wait a few seconds.'}
      </Banner>
      <dl className="mt-4">
        <StatusRow label="API" value="Reachable" />
        <StatusRow label="Database" value={health.checks.database === 'up' ? 'Connected' : 'Not connected'} />
        <StatusRow label="Version" value={health.version} />
        <StatusRow label="Environment" value={health.environment} />
        <StatusRow label="API base URL" value={API_BASE_URL} />
        <StatusRow label="Last checked" value={new Date(health.timestamp).toLocaleString()} />
      </dl>
    </Card>
  );
}

function ComponentPreview() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const nameError = submitted && name.trim().length < 2 ? 'Enter at least 2 characters.' : undefined;

  return (
    <Card title="UI components" description="Shared building blocks used by every page.">
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (name.trim().length >= 2) toast.show({ message: `Saved “${name.trim()}”.`, variant: 'success' });
        }}
      >
        <TextField
          label="Sample medicine name"
          hint="Validation demo: at least 2 characters."
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={nameError}
          className="flex-1"
        />
        <Button type="submit">Validate</Button>
      </form>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open dialog
        </Button>
        <Button variant="ghost" onClick={() => toast.show({ message: 'This is an info toast.' })}>
          Show toast
        </Button>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Sample dialog"
        footer={<Button onClick={() => setOpen(false)}>Close</Button>}
      >
        Dialogs trap focus, close with Escape, and return focus to the button that opened them.
      </Modal>
    </Card>
  );
}

export function DebugPage() {
  return (
    <Page title="System status" description="Developer diagnostics for the API, database, and UI kit.">
      <HealthPanel />
      <ComponentPreview />
    </Page>
  );
}
