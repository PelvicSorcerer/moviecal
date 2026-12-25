import type { HTMLAttributes, ReactNode } from 'react';

import { cx } from './cx';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** Element to render. Use "section" with a title, "li" inside a list. */
  as?: 'div' | 'section' | 'article' | 'li';
  /** Section title, rendered as a heading. */
  title?: ReactNode;
  /** Heading level for the title. Page titles are h1, so sections start at 2. */
  headingLevel?: 2 | 3 | 4;
  /** One or two sentences under the title. */
  description?: ReactNode;
  /** Buttons or links shown beside the title. */
  actions?: ReactNode;
  /** Remove the padding, for content that runs edge to edge such as a list with dividers. */
  flush?: boolean;
}

/** A white surface with a border. Do not put a Card inside a Card. */
export function Card({
  as: Tag = 'div',
  title,
  headingLevel = 2,
  description,
  actions,
  flush = false,
  className,
  children,
  ...props
}: CardProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const hasHeader = Boolean(title || description || actions);

  return (
    <Tag
      className={cx(
        'min-w-0 rounded-xl border border-line bg-surface shadow-sm',
        !flush && 'p-4 sm:p-6',
        className,
      )}
      {...props}
    >
      {hasHeader ? (
        <div
          className={cx(
            'flex flex-wrap items-center justify-between gap-x-4 gap-y-3',
            flush && 'p-4 sm:p-6',
            children && !flush ? 'mb-4' : null,
          )}
        >
          <div className="min-w-0 flex-1 basis-64">
            {title ? <Heading className="text-lg font-semibold text-ink">{title}</Heading> : null}
            {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}
