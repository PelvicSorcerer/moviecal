'use client';

import { useId } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { NormalizedMovieSummary } from '../../lib/tmdb/client';
import type { WatchlistSummary } from '../../lib/watchlist';
import { ImdbLink } from '../imdb-link';
import { Badge, Button, ButtonLink, MovieCard } from '../ui';
import type { MovieListsState } from './use-movie-lists';

/** One checkbox per list. A tick saves straight away. */
function ListChoices({
  id,
  lists,
  movie,
  watchlists,
}: {
  id: string;
  lists: MovieListsState;
  movie: NormalizedMovieSummary;
  watchlists: WatchlistSummary[];
}) {
  return (
    <fieldset id={id} className="border-t border-line pt-3">
      <legend className="sr-only">Lists for {movie.title}</legend>
      <ul className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-4">
        {watchlists.map((watchlist) => {
          const onList = lists.isOnList(movie.tmdbId, watchlist.id);
          const isSaving = lists.isSaving(movie.tmdbId, watchlist.id);

          return (
            <li key={watchlist.id} className="min-w-0">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-ink hover:bg-subtle">
                {/* While saving it shows the new choice. Not disabled, to keep the focus. */}
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-accent"
                  checked={isSaving ? !onList : onList}
                  aria-disabled={isSaving || undefined}
                  onChange={() => void lists.setOnList(movie.tmdbId, watchlist, !onList)}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{watchlist.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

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
  const onlyList = editable.length === 1 ? editable[0] : null;
  const current = watchlists.filter((watchlist) => lists.isOnList(movie.tmdbId, watchlist.id));
  const isListOpen = isChoosing && editable.length > 1;
  const error = lists.errorFor(movie.tmdbId);

  function renderActions() {
    if (signInHref) {
      return <ButtonLink href={signInHref} fullWidth>Sign in to add</ButtonLink>;
    }

    if (onlyList) {
      const onList = lists.isOnList(movie.tmdbId, onlyList.id);
      const isSaving = lists.isSaving(movie.tmdbId, onlyList.id);

      return (
        <Button
          fullWidth
          variant={onList ? 'quiet' : 'secondary'}
          className="[overflow-wrap:anywhere]"
          aria-disabled={isSaving || undefined}
          onClick={() => void lists.setOnList(movie.tmdbId, onlyList, !onList)}
        >
          {isSaving
            ? onList ? 'Removing…' : 'Adding…'
            : onList ? 'Remove' : `Add to ${onlyList.name}`}
        </Button>
      );
    }

    if (editable.length > 1) {
      return (
        <Button
          fullWidth
          aria-expanded={isChoosing}
          aria-controls={isChoosing ? choicesId : undefined}
          onClick={() => onChoosingChange(!isChoosing)}
        >
          {isChoosing ? 'Done' : current.length > 0 ? 'Change lists' : 'Add to a list'}
        </Button>
      );
    }

    return undefined;
  }

  return (
    <MovieCard
      as="li"
      title={movie.title}
      posterPath={movie.posterPath}
      releaseDate={formatReleaseDate(movie.releaseDate)}
      overview={movie.overview ?? undefined}
      badges={current.length > 0
        ? current.map((watchlist) => (
          <Badge key={watchlist.id} tone="success" className="whitespace-normal!">
            On {watchlist.name}
          </Badge>
        ))
        : undefined}
      actions={
        // Side by side on phones, to keep long results short.
        <div className="flex flex-wrap gap-2 sm:flex-col sm:flex-nowrap">
          <div className="min-w-0 flex-1 empty:hidden">{renderActions()}</div>
          <ImdbLink movie={movie} />
        </div>
      }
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
