import { Spinner } from './Spinner';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-3 py-10 text-ink-muted"
    >
      <Spinner className="text-primary" />
      <span>{label}</span>
    </div>
  );
}
