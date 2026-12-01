import { Button } from './Button';

export interface ErrorStateProps {
  title?: string;
  message: string;
  requestId?: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  requestId,
  onRetry,
  retrying = false,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-2 rounded-card border border-danger/40 bg-danger-soft px-6 py-8 text-center"
    >
      <h2 className="text-lg font-semibold text-danger">{title}</h2>
      <p className="max-w-prose text-ink">{message}</p>
      {requestId && <p className="text-sm text-ink-muted">Reference: {requestId}</p>}
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} loading={retrying} className="mt-2">
          Try again
        </Button>
      )}
    </div>
  );
}
