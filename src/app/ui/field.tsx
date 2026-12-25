import type { ReactNode } from 'react';

import { cx } from './cx';

export interface FieldOptions {
  /** The visible label. Always required, even when hidden. */
  label: ReactNode;
  /** Keep the label for screen readers only (for example a search box beside a Search button). */
  hideLabel?: boolean;
  /** Help text under the control. */
  hint?: ReactNode;
  /** Error text under the control. Also marks the control invalid. */
  error?: ReactNode;
  /** Class names for the wrapper, for layout such as "flex-1". */
  className?: string;
}

interface FieldProps extends FieldOptions {
  id: string;
  children: ReactNode;
}

export const controlClasses =
  'block min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-slate-500 disabled:cursor-not-allowed disabled:bg-subtle disabled:text-muted aria-invalid:border-danger sm:text-sm';

export function describedBy(id: string, { hint, error }: Pick<FieldOptions, 'hint' | 'error'>): string | undefined {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

/** Label, help text and error text around one form control. Used by TextField and Select. */
export function Field({ id, label, hideLabel, hint, error, className, children }: FieldProps) {
  return (
    <div className={cx('min-w-0', className)}>
      <label
        htmlFor={id}
        className={hideLabel ? 'sr-only' : 'mb-1.5 block text-sm font-medium text-ink'}
      >
        {label}
      </label>
      {children}
      {hint ? <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p> : null}
      {error ? <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-danger">{error}</p> : null}
    </div>
  );
}
