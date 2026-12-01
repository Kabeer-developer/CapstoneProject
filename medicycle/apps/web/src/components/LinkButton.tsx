import { Link, type LinkProps } from 'react-router';
import { cn } from './cn';

type Variant = 'primary' | 'secondary' | 'ghost';

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  secondary: 'bg-surface text-ink border border-border hover:bg-muted',
  ghost: 'bg-transparent text-primary hover:bg-primary-soft',
};

/** A navigation link styled like a Button (use for navigation, Button for actions). */
export function LinkButton({ variant = 'primary', className, ...props }: LinkProps & { variant?: Variant }) {
  return (
    <Link
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 font-medium transition-colors',
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
