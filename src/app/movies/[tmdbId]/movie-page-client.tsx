'use client';

import { useId, useState, type ReactNode } from 'react';

import { formatReleaseDate } from '../../../lib/format-release-date';
import { letterboxdMovieUrl } from '../../../lib/letterboxd';
import type { TheaterStatus } from '../../../lib/showtimes/shared';
import { mayHaveShowtimes } from '../../../lib/showtimes/theater-status';
import type { MoviePageDetails } from '../../../lib/tmdb/client';
import type { WatchlistSummary } from '../../../lib/watchlist';
import { ImdbLink } from '../../imdb-link';
import { describeMovie, MovieCredits, MovieOverview } from '../../movie-info';
import { MoviePoster } from '../../movie-poster';
import { ListButton, ListChoices } from '../../search/list-picker';
import { useMovieLists } from '../../search/use-movie-lists';
import { Alert, BackLink, Button, ButtonLink, Card, PageHeader, TextLink } from '../../ui';
import { RateOnLetterboxdLink } from '../../watchlist/rate-on-letterboxd-link';
import { ShowtimesPanel } from '../../watchlist/showtimes-panel';
import { useLocalDay, useLocalToday } from '../../watchlist/use-local-today';
import { useWatchedMark } from './use-watched-mark';

/** Where a movie stands for the person signed in. */
export interface MovieStanding {
  /** The movie's item on each list that has it, by list id. */
  itemIds: Record<string, string>;
  watchedAt: string | null;
  watchlists: WatchlistSummary[];
}

const NO_STANDING: MovieStanding = { itemIds: {}, watchedAt: null, watchlists: [] };

// Side by side on phones when the words fit.
const ACTION = 'flex-1 basis-auto [overflow-wrap:anywhere] sm:flex-none';

/** For a movie that plays in the US, but wasn't found near the person's home. */
export interface NotNearHome {
  /** The day of the check, YYYY-MM-DD in UTC. */
  checkedOn: string;
  zip: string;
}

/** Everything about one movie, and what the visitor can do with it. */
export function MoviePageClient({
  back,
  friends,
  movie,
  notNearHome = null,
  showtimesEnabled,
  signInHref,
  standing,
}: {
  back: { href: string; label: string };
  /** Who else wants to see it, which can come later than the rest. */
  friends?: ReactNode;
  movie: MoviePageDetails & { theaterStatus: TheaterStatus };
  /** Null also when it plays nearby, or when that isn't known. */
  notNearHome?: NotNearHome | null;
  showtimesEnabled: boolean;
  signInHref: string;
  /** Null for a visitor who is not signed in. */
  standing: MovieStanding | 'unavailable' | null;
}) {
  const { tmdbId } = movie;
  const { itemIds, watchedAt: savedWatchedAt, watchlists } =
    standing && standing !== 'unavailable' ? standing : NO_STANDING;
  const today = useLocalToday();
  const lists = useMovieLists({ [tmdbId]: itemIds });
  const mark = useWatchedMark(savedWatchedAt);
  const choicesId = useId();
  const showtimesId = useId();
  const [isChoosing, setIsChoosing] = useState(false);
  const [isShowingTimes, setIsShowingTimes] = useState(false);

  const editable = watchlists.filter((watchlist) => watchlist.canEdit);
  const current = watchlists.filter((watchlist) => lists.isOnList(tmdbId, watchlist.id));
  const isOnAList = current.length > 0;
  // A mark is kept after the movie leaves every list, but it is not shown then.
  const watchedAt = isOnAList ? mark.watchedAt : null;
  const watchedDay = useLocalDay(watchedAt);
  // Showtimes need an account.
  const hasShowtimes = showtimesEnabled && standing !== null && !watchedAt
    && mayHaveShowtimes(movie, today);
  const farAway = hasShowtimes ? notNearHome : null;
  const listError = lists.errorFor(tmdbId);

  function toggleWatched() {
    const [{ id: watchlistId }] = current;
    const itemId = lists.itemIdFor(tmdbId, watchlistId);

    if (itemId) {
      void mark.setWatched(!watchedAt, { itemId, watchlistId });
    }
  }

  const facts = describeMovie(movie);

  const showtimesButton = (
    <Button
      variant={farAway ? 'secondary' : 'primary'}
      className={farAway ? undefined : ACTION}
      aria-controls={isShowingTimes ? showtimesId : undefined}
      aria-expanded={isShowingTimes}
      onClick={() => setIsShowingTimes(!isShowingTimes)}
    >
      {isShowingTimes ? 'Hide showtimes' : farAway ? 'Check showtimes' : 'Showtimes'}
    </Button>
  );

  return (
    <div className="flex flex-col gap-2">
      <BackLink {...back} />

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-6 sm:grid-rows-[auto_1fr] sm:gap-x-8">
        <div className="sm:row-span-2">
          <MoviePoster posterPath={movie.posterPath} size="large" title={movie.title} />
        </div>

        <PageHeader
          title={movie.title}
          description={facts || undefined}
          className="self-end sm:self-start"
        />

        <div className="col-span-2 flex min-w-0 flex-col gap-6 sm:col-span-1 sm:col-start-2">
          <div className="flex flex-col gap-4 empty:hidden">
            <div className="flex flex-wrap gap-2 empty:hidden">
              {hasShowtimes && !farAway ? showtimesButton : null}
              {watchedAt ? (
                <RateOnLetterboxdLink movie={movie} variant="primary" className={ACTION} />
              ) : null}
              {standing === null ? (
                <ButtonLink href={signInHref} variant="primary" className={ACTION}>Sign in to add</ButtonLink>
              ) : null}
              {/* It stays in one place, so a change of lists never moves the focus. */}
              {editable.length > 0 ? (
                <ListButton
                  choicesId={choicesId}
                  className={ACTION}
                  isChoosing={isChoosing}
                  isOnAList={isOnAList}
                  lists={lists}
                  movie={movie}
                  onChoosingChange={setIsChoosing}
                  removeLabel={`Remove from ${editable[0].name}`}
                  variant={isOnAList || (hasShowtimes && !farAway) ? 'secondary' : 'primary'}
                  watchlists={editable}
                />
              ) : null}
              {movie.trailerUrl ? (
                <ButtonLink
                  href={movie.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={ACTION}
                >
                  Trailer <span className="sr-only">({movie.title}, opens YouTube in a new tab)</span>
                </ButtonLink>
              ) : null}
            </div>

            {isChoosing && editable.length > 1 ? (
              <ListChoices id={choicesId} lists={lists} movie={movie} watchlists={editable} />
            ) : null}
            {listError ? <Alert tone="error">{listError}</Alert> : null}
            {standing === 'unavailable' ? (
              <Alert role="note">
                We could not load your watchlists, so you cannot see or change them here right now.
              </Alert>
            ) : null}
            {farAway ? (
              <Card className="flex flex-col items-start gap-3 text-sm">
                <div>
                  <p className="font-semibold text-ink">No showtimes found near {farAway.zip}</p>
                  <p className="mt-1 text-muted">
                    {/* The day in UTC can be ahead of the visitor's. */}
                    Last checked {farAway.checkedOn < today ? formatReleaseDate(farAway.checkedOn) : 'today'}.
                    {' '}It is playing elsewhere in the US.
                  </p>
                </div>
                {showtimesButton}
              </Card>
            ) : null}
            {hasShowtimes && isShowingTimes ? (
              <div className="text-sm text-muted">
                <ShowtimesPanel id={showtimesId} isOnMoviePage movie={movie} today={today} />
              </div>
            ) : null}
          </div>

          <p role="status" className="sr-only">{lists.announcement}</p>

          {friends}

          {isOnAList ? (
            <Card flush className="divide-y divide-line px-4 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <p role="status" className="text-sm text-ink">
                  {watchedAt ? (
                    <>
                      <span className="font-semibold">Watched</span>
                      <span className="block text-muted">{formatReleaseDate(watchedDay)}</span>
                    </>
                  ) : 'Not watched yet'}
                </p>
                {/* Not disabled while saving, to keep the focus. */}
                <Button aria-disabled={mark.isSaving || undefined} onClick={toggleWatched}>
                  {mark.isSaving ? 'Saving…' : watchedAt ? 'Mark as unwatched' : 'Mark as watched'}
                </Button>
                {mark.error ? (
                  <p role="alert" className="basis-full text-sm text-danger">{mark.error}</p>
                ) : null}
              </div>
              <p className="py-3 text-sm text-ink [overflow-wrap:anywhere]">
                <span className="font-semibold">On your lists</span>
                <span className="block text-muted">{current.map(({ name }) => name).join(', ')}</span>
              </p>
            </Card>
          ) : null}

          <MovieOverview overview={movie.overview} />
          <MovieCredits movie={movie} />

          <p className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <ImdbLink movie={{ ...movie, imdbId: movie.imdbId ?? undefined }} />
            {/* Once watched, the main button goes there. */}
            {watchedAt ? null : (
              <TextLink
                href={letterboxdMovieUrl(tmdbId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-sm"
              >
                Letterboxd<span className="sr-only"> ({movie.title}, opens in a new tab)</span>
              </TextLink>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
