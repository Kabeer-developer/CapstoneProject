import type { ReactNode } from 'react';
import { cn } from './cn';

export type BannerVariant = 'info' | 'success' | 'warning' | 'error';

export interface BannerProps {
  variant?: BannerVariant;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const styles: Record<BannerVariant, string> = {
  info: 'bg-info-soft border-info/40 text-info',
  success: 'bg-success-soft border-success/40 text-success',
  warning: 'bg-warning-soft border-warning/40 text-warning',
  error: 'bg-danger-soft border-danger/40 text-danger',
};

export function Banner({ variant = 'info', title, children, actions, onDismiss, className }: BannerProps) {
  const urgent = variant === 'error' || variant === 'warning';
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3',
        styles[variant],
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-ink">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-m-1 rounded p-1 text-ink-muted hover:text-ink"
        >
          <span aria-hidden="true">✕</span>
        </button>
      )}
    </div>
  );
}
