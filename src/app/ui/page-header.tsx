import type { ReactNode } from 'react';

import { cx } from './cx';
import { TextLink } from './text-link';

export interface PageHeaderProps {
  /** The page title. Rendered as the only h1 on the page. */
  title: ReactNode;
  /** One line under the title. */
  description?: ReactNode;
  /** Buttons or links for the page; at most one primary. */
  actions?: ReactNode;
  /** A link back to the parent page, shown above the title. */
  back?: { href: string; label: string };
  /** id for the h1, for aria-labelledby. */
  titleId?: string;
  className?: string;
}

/** The title block at the top of every page. */
export function PageHeader({ title, description, actions, back, titleId, className }: PageHeaderProps) {
  return (
    <div className={cx('min-w-0', className)}>
      {back ? (
        <p className="mb-2 text-sm">
          <TextLink href={back.href} className="inline-flex min-h-11 items-center no-underline hover:underline">
            <span aria-hidden="true">←&nbsp;</span>
            {back.label}
          </TextLink>
        </p>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 id={titleId} className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl [overflow-wrap:anywhere]">
            {title}
          </h1>
          {description ? <p className="mt-2 max-w-2xl text-base text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
