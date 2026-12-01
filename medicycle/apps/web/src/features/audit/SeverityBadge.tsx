import type { AuditSeverity } from '@medicycle/shared';
import { cn } from '../../components/cn';
import { SEVERITY_LABELS, SEVERITY_STYLES } from './labels';

export function SeverityBadge({ severity }: { severity: AuditSeverity }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold',
        SEVERITY_STYLES[severity],
      )}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  );
}
