'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import { moviePageHref } from '../../lib/movie-page';
import { mayHaveShowtimes } from '../../lib/showtimes/theater-status';
import type { WatchlistItem } from '../../lib/watchlist';
import { WATCHLIST_SHOWS, type WatchlistShow } from '../../lib/watchlist-view';
import { Badge, Button, EmptyState, MovieCard } from '../ui';
import { cx } from '../ui/cx';
import { RateOnLetterboxdLink } from './rate-on-letterboxd-link';
import { ShowtimesPanel } from './showtimes-panel';
import { useLocalToday } from './use-local-today';
import type { WatchedMoviesState } from './use-watched-movies';

const SHOW_LABELS: Record<WatchlistShow, string> = {
  'to-watch': 'To watch',
  watched: 'Watched',
};

/** Switches one list between the movies still to watch and the watched ones. */
export function WatchedSwitch({
  counts,
  onChange,
  show,
}: {
  counts: WatchedMoviesState['counts'];
  onChange(show: WatchlistShow): void;
  show: WatchlistShow;
}) {
  return (
    <div
      role="group"
      aria-label="Movies to show"
      className="flex w-full gap-1 rounded-lg border border-line p-1 sm:w-max"
    >
      {WATCHLIST_SHOWS.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={show === value}
          className={cx(
            'min-h-11 flex-1 rounded-md px-4 text-sm font-medium whitespace-nowrap transition-colors',
            show === value
              ? 'bg-accent-soft text-accent-hover'
              : 'text-muted hover:bg-subtle hover:text-ink',
          )}
          onClick={() => onChange(value)}
        >
          {SHOW_LABELS[value]} ({counts[value]})
        </button>
      ))}
    </div>
  );
}

/** For a list that has movies, but none in the view on screen. */
export function WatchedEmptyState({
  className,
  show,
}: {
  className?: string;
  show: WatchlistShow;
}) {
  return (
    <div className={className}>
      <EmptyState
        className="border-0!"
        headingLevel={3}
        title={show === 'watched' ? 'Nothing watched yet' : 'You’ve watched everything here'}
        description={
          show === 'watched'
            ? 'Mark a movie as watched and it moves here.'
            : 'Every movie on this list is under Watched.'
        }
      />
    </div>
  );
}

/** Takes a movie's place in the list right after it was marked. */
function WatchedConfirmation({
  change,
  item,
  watched,
}: {
  change: 'watched' | 'unwatched';
  item: WatchlistItem;
  watched: WatchedMoviesState;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const isSaving = watched.isSaving(item);
  const error = watched.errorFor(item);

  // The button that was pressed is gone, so move focus here. This is also what
  // makes a screen reader read the confirmation.
  useLayoutEffect(() => ref.current?.focus({ preventScroll: true }), []);

  return (
    <li ref={ref} tabIndex={-1} className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-48 text-sm text-ink [overflow-wrap:anywhere]">
          {change === 'watched' ? 'Marked ' : 'Moved '}
          <span className="font-semibold">{item.movie.title}</span>
          {change === 'watched' ? ' as watched.' : ' back to To watch.'}
        </p>
        {change === 'watched' ? (
          <div className="flex flex-wrap gap-2">
            <RateOnLetterboxdLink movie={item.movie} />
            <Button
              variant="quiet"
              disabled={isSaving}
              onClick={() => void watched.setWatched(item, false)}
            >
              {isSaving ? 'Undoing…' : 'Undo'}
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </li>
  );
}

/** The rows of a list. Each opens its movie's page, which holds everything else. */
export function WatchlistMovies({
  className,
  heading,
  isRemoving,
  items,
  listHref,
  onRemove,
  showtimesEnabled = false,
  watched,
}: {
  className?: string;
  /** Names this part of the list, when the list is shown in parts. */
  heading?: string;
  isRemoving(item: WatchlistItem): boolean;
  items: WatchlistItem[];
  /** The address of this list as it is shown now, for the way back from a movie. */
  listHref: string;
  /** Leave out when the person cannot change the list. */
  onRemove?(item: WatchlistItem): void;
  /** Offers showtimes for movies that may have them near the person's home ZIP code. */
  showtimesEnabled?: boolean;
  watched: WatchedMoviesState;
}) {
  const today = useLocalToday();
  const headingId = useId();
  const showtimesId = useId();
  const [showtimesItemId, setShowtimesItemId] = useState<string | null>(null);

  return (
    <>
      {heading ? (
        <h3
          id={headingId}
          className={cx('border-t border-line bg-subtle py-2 text-sm font-semibold text-muted', className)}
        >
          {heading}
        </h3>
      ) : null}
      <ul
        aria-labelledby={heading ? headingId : undefined}
        className={cx('divide-y divide-line border-t border-line', className)}
      >
        {items.map((item) => {
          const change = watched.changeFor(item);

          if (change) {
            return (
              <WatchedConfirmation key={item.id} change={change} item={item} watched={watched} />
            );
          }

          const watchedAt = watched.watchedAt(item);
          const isSaving = watched.isSaving(item);
          const error = watched.errorFor(item);
          const removing = isRemoving(item);
          const hasShowtimes = showtimesEnabled && !watchedAt
            && mayHaveShowtimes(item.movie, today)
            // Its page still leads to a lookup.
            && item.movie.nearHome?.status !== 'no';
          const showtimesOpen = hasShowtimes && showtimesItemId === item.id;

          return (
            <MovieCard
              key={item.id}
              as="li"
              variant="row"
              headingLevel={heading ? 4 : 3}
              title={item.movie.title}
              posterPath={item.movie.posterPath}
              href={moviePageHref(item.movie.tmdbId, listHref)}
              releaseDate={formatReleaseDate(item.movie.releaseDate)}
              badges={watchedAt ? <Badge tone="success">Watched</Badge> : undefined}
              actions={
                // Side by side on phones, to keep long lists short.
                <div className="flex flex-wrap gap-2 sm:flex-col sm:flex-nowrap">
                  {hasShowtimes ? (
                    <Button
                      className="basis-full sm:basis-auto"
                      aria-controls={showtimesOpen ? showtimesId : undefined}
                      aria-expanded={showtimesOpen}
                      onClick={() => setShowtimesItemId(showtimesOpen ? null : item.id)}
                    >
                      {showtimesOpen ? 'Hide showtimes' : 'Showtimes'}
                    </Button>
                  ) : null}
                  <Button
                    className="flex-1"
                    autoFocus={watched.isRestored(item)}
                    disabled={isSaving || removing}
                    onClick={() => void watched.setWatched(item, !watchedAt)}
                  >
                    {isSaving ? 'Saving…' : watchedAt ? 'Mark as unwatched' : 'Mark as watched'}
                  </Button>
                  {onRemove ? (
                    <Button
                      variant="quiet"
                      disabled={isSaving || removing}
                      onClick={() => onRemove(item)}
                    >
                      {removing ? 'Removing…' : 'Remove'}
                    </Button>
                  ) : null}
                </div>
              }
            >
              {error ? <p role="alert" className="text-danger">{error}</p> : null}
              {showtimesOpen ? (
                <ShowtimesPanel id={showtimesId} movie={item.movie} today={today} />
              ) : null}
            </MovieCard>
          );
        })}
      </ul>
    </>
  );
}
