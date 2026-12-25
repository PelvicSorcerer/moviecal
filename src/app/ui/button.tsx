import Link from 'next/link';
import type { ButtonHTMLAttributes, ComponentProps } from 'react';

import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

interface ButtonStyleOptions {
  variant?: ButtonVariant;
  /** Stretch to the width of the container (useful on phones). */
  fullWidth?: boolean;
  className?: string;
}

const base =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-center text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-hover',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-subtle',
  quiet: 'text-accent hover:bg-accent-soft hover:text-accent-hover',
  danger: 'bg-danger text-white hover:bg-danger-hover',
};

/** Class names for a button look, for the rare element that is neither Button nor ButtonLink. */
export function buttonClasses({ variant = 'secondary', fullWidth, className }: ButtonStyleOptions = {}): string {
  return cx(base, variants[variant], fullWidth && 'w-full', className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & ButtonStyleOptions;

/** A button. Defaults to type="button"; pass type="submit" inside forms. */
export function Button({ variant, fullWidth, className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={buttonClasses({ variant, fullWidth, className })} {...props} />;
}

export type ButtonLinkProps = ComponentProps<typeof Link> & ButtonStyleOptions;

/** A link that looks like a button. Use it when the action navigates. */
export function ButtonLink({ variant, fullWidth, className, ...props }: ButtonLinkProps) {
  return <Link className={buttonClasses({ variant, fullWidth, className })} {...props} />;
}
