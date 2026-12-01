import type { PublicUser } from '@medicycle/shared';
import { cn } from '../../components/cn';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1 ? `${parts[0]![0]}${parts[parts.length - 1]![0]}` : (parts[0]?.slice(0, 2) ?? '?');
  return letters.toUpperCase();
}

const sizes = { sm: 'size-9 text-sm', md: 'size-12 text-base', lg: 'size-24 text-2xl' } as const;

export function Avatar({
  user,
  size = 'md',
}: {
  user: Pick<PublicUser, 'name' | 'avatarUrl'>;
  size?: keyof typeof sizes;
}) {
  if (user.avatarUrl) {
    return (
      <img
        src={user.avatarUrl}
        alt=""
        className={cn('rounded-full border border-border object-cover', sizes[size])}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-hover',
        sizes[size],
      )}
    >
      {initials(user.name)}
    </span>
  );
}
