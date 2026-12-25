import type { ReactNode } from 'react';

import { cx } from './cx';

export interface EmptyStateProps {
  /** What is empty, in a few words: "No movies yet". */
  title: ReactNode;
  /** What to do about it. */
  description?: ReactNode;
  /** One button or link. */
  action?: ReactNode;
  /** Heading level for the title. */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/** Shown in place of a list that has nothing in it. */
export function EmptyState({ title, description, action, headingLevel = 2, className }: EmptyStateProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';

  return (
    <div
      className={cx(
        'rounded-xl border border-dashed border-line-strong bg-surface px-4 py-10 text-center sm:px-6',
        className,
      )}
    >
      <Heading className="text-base font-semibold text-ink">{title}</Heading>
      {description ? <p className="mx-auto mt-1 max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
