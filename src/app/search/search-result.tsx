'use client';

import { useId, type ReactNode } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import { moviePageHref } from '../../lib/movie-page';
import type { NormalizedMovieSummary } from '../../lib/tmdb/client';
import type { WatchlistSummary } from '../../lib/watchlist';
import { Badge, Button, ButtonLink, MovieCard } from '../ui';
import { ListButton, ListChoices } from './list-picker';
import type { MovieListsState } from './use-movie-lists';

/** A movie in the search results, with the lists it is on and a way to change them. */
export function SearchResult({
  isChoosing,
  lists,
  movie,
  onChoosingChange,
  placing,
  searchHref,
  signInHref,
  targetWatchlist,
  watchlists,
}: {
  /** True while this movie's list choices are open. */
  isChoosing: boolean;
  lists: MovieListsState;
  movie: NormalizedMovieSummary;
  onChoosingChange(isChoosing: boolean): void;
  /** Offers to give the movie its place, right after it was added. */
  placing?: ReactNode;
  /** The address of this search, for the way back from a movie. */
  searchHref: string;
  /** Set for visitors who are not signed in. */
  signInHref: string | null;
  /** The list the search was opened from. The main button changes this one. */
  targetWatchlist?: WatchlistSummary;
  watchlists: WatchlistSummary[];
}) {
  const choicesId = useId();
  const editable = watchlists.filter((watchlist) => watchlist.canEdit);
  // The lists that the opened choices offer.
  const choices = editable.filter((watchlist) => watchlist !== targetWatchlist);
  const current = watchlists.filter((watchlist) => lists.isOnList(movie.tmdbId, watchlist.id));
  const isListOpen = isChoosing && (targetWatchlist ? choices.length > 0 : choices.length > 1);
  const error = lists.errorFor(movie.tmdbId);

  function renderActions() {
    if (signInHref) {
      return <ButtonLink href={signInHref} fullWidth>Sign in to add</ButtonLink>;
    }

    return editable.length > 0 ? (
      <>
        <ListButton
          choicesId={choicesId}
          className="[overflow-wrap:anywhere]"
          fullWidth
          isChoosing={isChoosing}
          isOnAList={current.length > 0}
          lists={lists}
          movie={movie}
          onChoosingChange={onChoosingChange}
          watchlists={targetWatchlist ? [targetWatchlist] : editable}
        />
        {targetWatchlist && choices.length > 0 ? (
          <Button
            variant="quiet"
            fullWidth
            aria-expanded={isChoosing}
            aria-controls={isChoosing ? choicesId : undefined}
            onClick={() => onChoosingChange(!isChoosing)}
          >
            {isChoosing ? 'Done' : 'Other lists'}
          </Button>
        ) : null}
      </>
    ) : undefined;
  }

  return (
    <MovieCard
      as="li"
      title={movie.title}
      posterPath={movie.posterPath}
      href={moviePageHref(movie.tmdbId, searchHref)}
      releaseDate={formatReleaseDate(movie.releaseDate)}
      badges={current.map((watchlist) => (
        <Badge key={watchlist.id} tone="success" className="whitespace-normal!">
          On {watchlist.name}
        </Badge>
      ))}
      actions={renderActions()}
    >
      {isListOpen || error || placing ? (
        <>
          {isListOpen ? (
            <ListChoices id={choicesId} lists={lists} movie={movie} watchlists={choices} />
          ) : null}
          {error ? <p role="alert" className="mt-2 font-medium text-danger">{error}</p> : null}
          {placing}
        </>
      ) : null}
    </MovieCard>
  );
}
