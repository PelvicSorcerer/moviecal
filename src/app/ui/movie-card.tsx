import Link from 'next/link';
import type { ReactNode } from 'react';

import { MoviePoster } from '../movie-poster';
import { cx } from './cx';
import { OpeningIndicator } from './opening-indicator';

export interface MovieCardProps {
  title: string;
  posterPath: string | null;
  /** The movie's page. Makes everything but the actions and status a link to it. */
  href?: string;
  /** Release date text, already formatted (see formatReleaseDate). */
  releaseDate?: ReactNode;
  /** Plot summary. Clamped to three lines. */
  overview?: ReactNode;
  /** More about this movie, under the overview and never clamped. */
  details?: ReactNode;
  /** Badges shown beside the release date. */
  badges?: ReactNode;
  /** Buttons for this movie. Beside the text on wide screens, under it on phones. */
  actions?: ReactNode;
  /** Status or error text for this movie, shown under everything else. */
  children?: ReactNode;
  /** Element to render. Use "li" inside a list. */
  as?: 'article' | 'li' | 'div';
  /** "card" has its own border. "row" has none, for lists inside a Card with dividers. */
  variant?: 'card' | 'row';
  /** Heading level for the title. */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/** One movie: poster, title, release date, overview and actions. */
export function MovieCard({
  title,
  posterPath,
  href,
  releaseDate,
  overview,
  details,
  badges,
  actions,
  children,
  as: Tag = 'article',
  variant = 'card',
  headingLevel = 3,
  className,
}: MovieCardProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';

  return (
    <Tag
      className={cx(
        'relative min-w-0',
        variant === 'card' ? 'rounded-xl border border-line bg-surface p-4 shadow-sm' : 'py-4',
        className,
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <MoviePoster posterPath={posterPath} title={title} />
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <Heading className="text-base font-semibold text-ink">
              {href ? (
                // Not prefetched: each page looks its movie up.
                <Link href={href} prefetch={false} className="after:absolute after:inset-0 hover:underline">
                  {title}
                  <OpeningIndicator label="Opening movie…" />
                </Link>
              ) : title}
            </Heading>
            {releaseDate || badges ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {releaseDate ? <p className="text-sm text-muted">{releaseDate}</p> : null}
                {badges}
              </div>
            ) : null}
            {overview ? <p className="mt-2 line-clamp-3 max-w-2xl text-sm text-muted">{overview}</p> : null}
            {details ? <div className="mt-2 max-w-2xl text-sm text-muted">{details}</div> : null}
          </div>
        </div>
        {actions ? (
          <div className="relative flex shrink-0 flex-col gap-2 sm:w-44">{actions}</div>
        ) : null}
      </div>
      {children ? <div className="relative mt-3 text-sm text-muted">{children}</div> : null}
    </Tag>
  );
}
