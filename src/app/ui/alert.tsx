import type { HTMLAttributes, ReactNode } from 'react';

import { cx } from './cx';

export type AlertTone = 'success' | 'error' | 'info';

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: AlertTone;
  /** A short bold first line. */
  title?: ReactNode;
  /** A button or link shown under the message, such as "Try again". */
  action?: ReactNode;
}

const tones: Record<AlertTone, { box: string; title: string }> = {
  success: { box: 'border-success/30 bg-success-soft', title: 'text-success' },
  error: { box: 'border-danger/30 bg-danger-soft', title: 'text-danger' },
  info: { box: 'border-accent/30 bg-accent-soft', title: 'text-accent-hover' },
};

/**
 * A message about something that happened. Errors are announced at once
 * (role="alert"); success and info wait their turn (role="status").
 * Pass role to override, for example role={undefined} for static notes.
 */
export function Alert({ tone = 'info', title, action, className, children, ...props }: AlertProps) {
  const styles = tones[tone];

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      data-tone={tone}
      className={cx('rounded-lg border px-4 py-3 text-sm text-ink [overflow-wrap:anywhere]', styles.box, className)}
      {...props}
    >
      {title ? <p className={cx('font-semibold', styles.title)}>{title}</p> : null}
      {children ? <div className={title ? 'mt-1' : undefined}>{children}</div> : null}
      {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}
