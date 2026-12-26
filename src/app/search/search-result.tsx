'use client';

import { useId } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { NormalizedMovieSummary } from '../../lib/tmdb/client';
import type { WatchlistSummary } from '../../lib/watchlist';
import { ImdbLink } from '../imdb-link';
import { Badge, ButtonLink, MovieCard } from '../ui';
import { ListButton, ListChoices } from './list-picker';
import type { MovieListsState } from './use-movie-lists';

/** A movie in the search results, with the lists it is on and a way to change them. */
export function SearchResult({
  isChoosing,
  lists,
  movie,
  onChoosingChange,
  signInHref,
  watchlists,
}: {
  /** True while this movie's list choices are open. */
  isChoosing: boolean;
  lists: MovieListsState;
  movie: NormalizedMovieSummary;
  onChoosingChange(isChoosing: boolean): void;
  /** Set for visitors who are not signed in. */
  signInHref: string | null;
  watchlists: WatchlistSummary[];
}) {
  const choicesId = useId();
  const editable = watchlists.filter((watchlist) => watchlist.canEdit);
  const current = watchlists.filter((watchlist) => lists.isOnList(movie.tmdbId, watchlist.id));
  const isListOpen = isChoosing && editable.length > 1;
  const error = lists.errorFor(movie.tmdbId);

  function renderActions() {
    if (signInHref) {
      return <ButtonLink href={signInHref} fullWidth>Sign in to add</ButtonLink>;
    }

    return editable.length > 0 ? (
      <ListButton
        choicesId={choicesId}
        className="[overflow-wrap:anywhere]"
        fullWidth
        isChoosing={isChoosing}
        isOnAList={current.length > 0}
        lists={lists}
        movie={movie}
        onChoosingChange={onChoosingChange}
        watchlists={editable}
      />
    ) : undefined;
  }

  return (
    <MovieCard
      as="li"
      title={movie.title}
      posterPath={movie.posterPath}
      releaseDate={formatReleaseDate(movie.releaseDate)}
      overview={movie.overview ?? undefined}
      badges={
        <>
          <ImdbLink movie={movie} />
          {current.map((watchlist) => (
            <Badge key={watchlist.id} tone="success" className="whitespace-normal!">
              On {watchlist.name}
            </Badge>
          ))}
        </>
      }
      actions={renderActions()}
    >
      {isListOpen || error ? (
        <>
          {isListOpen ? (
            <ListChoices id={choicesId} lists={lists} movie={movie} watchlists={editable} />
          ) : null}
          {error ? <p role="alert" className="mt-2 font-medium text-danger">{error}</p> : null}
        </>
      ) : null}
    </MovieCard>
  );
}
