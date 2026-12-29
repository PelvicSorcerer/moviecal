'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  startTransition,
  useEffect,
  useRef,
  useState,
} from 'react';

import { RateLimitedError, readRequestError, TOO_MANY_LOOKUPS } from '../../lib/api/rate-limit';
import type { SavedMovies, WatchlistSummary } from '../../lib/watchlist';
import type { NormalizedMovieSummary } from '../../lib/tmdb/client';
import {
  Alert,
  Button,
  EmptyState,
  PageHeader,
  Skeleton,
  TextField,
  TextLink,
} from '../ui';
import { SearchResult } from './search-result';
import { PlaceMovie } from './place-movie';
import { usePlacingOffer } from './use-placing-offer';
import { useMovieLists } from './use-movie-lists';

type SearchStatus = 'idle' | 'loading' | 'success' | 'error';

interface SearchResponse {
  results?: NormalizedMovieSummary[];
  page?: number;
  totalPages?: number;
  totalResults?: number;
}

export interface SearchPageClientProps {
  availableWatchlists: WatchlistSummary[];
  initialQuery: string;
  isAuthenticated: boolean;
  /** The list this search was opened from, as given in the address. Anyone can write it. */
  listId?: string;
  savedMovies?: SavedMovies;
  watchlistLoadFailed?: boolean;
}

export function getSearchHref(pathname: string, query: string, listId?: string): string {
  const trimmedQuery = query.trim();
  const params = [
    listId ? `list=${encodeURIComponent(listId)}` : '',
    trimmedQuery ? `q=${encodeURIComponent(trimmedQuery)}` : '',
  ].filter(Boolean).join('&');

  return params ? `${pathname}?${params}` : pathname;
}

export function getWatchlistSignInHref(
  pathname: string,
  submittedQuery: string,
  listId?: string,
): string {
  return `/sign-in?next=${encodeURIComponent(getSearchHref(pathname, submittedQuery, listId))}`;
}

export function getResultCountLabel(resultCount: number): string {
  return resultCount === 1 ? '1 match' : `${resultCount.toLocaleString()} matches`;
}

function validTotalResults(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function shouldSyncSubmittedQuery(
  initialQuery: string,
  submittedQuery: string,
): boolean {
  return initialQuery !== submittedQuery;
}

const NO_SAVED_MOVIES: SavedMovies = {};

export function SearchPageClient({
  availableWatchlists,
  initialQuery,
  isAuthenticated,
  listId,
  savedMovies = NO_SAVED_MOVIES,
  watchlistLoadFailed = false,
}: SearchPageClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [searchNonce, setSearchNonce] = useState(0);
  const [status, setStatus] = useState<SearchStatus>(initialQuery ? 'loading' : 'idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [results, setResults] = useState<NormalizedMovieSummary[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState<number | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pagingError, setPagingError] = useState<string | null>(null);
  const pagingRequest = useRef<AbortController | null>(null);
  const editableWatchlists = availableWatchlists.filter((watchlist) => watchlist.canEdit);
  // A list the person cannot change, or does not have, is ignored.
  const targetWatchlist = editableWatchlists.find((watchlist) => watchlist.id === listId);
  const readOnlyWatchlists = availableWatchlists.filter((watchlist) => !watchlist.canEdit);
  const placing = usePlacingOffer();
  const lists = useMovieLists(savedMovies, placing.onListChange);
  const [choosingMovieId, setChoosingMovieId] = useState<number | null>(null);

  useEffect(() => {
    setQuery(initialQuery);

    if (!shouldSyncSubmittedQuery(initialQuery, submittedQuery)) {
      return;
    }

    setSubmittedQuery(initialQuery);
    setStatus(initialQuery ? 'loading' : 'idle');
    setErrorMessage(null);
  }, [initialQuery, submittedQuery]);

  useEffect(() => {
    let isCancelled = false;
    const controller = new AbortController();
    pagingRequest.current = controller;
    setPage(1);
    setTotalPages(1);
    setTotalResults(null);
    setChoosingMovieId(null);
    setIsLoadingMore(false);
    setPagingError(null);

    async function runSearch(nextQuery: string) {
      if (!nextQuery) {
        if (!isCancelled) {
          setResults([]);
          setErrorMessage(null);
          setStatus('idle');
        }

        return;
      }

      if (!isCancelled) {
        setStatus('loading');
        setErrorMessage(null);
      }

      try {
        const response = await fetch(
          `/api/movies/search?q=${encodeURIComponent(nextQuery)}`,
          {
            method: 'GET',
            cache: 'no-store',
          },
        );

        if (!response.ok) {
          throw await readRequestError(response);
        }

        const payload = (await response.json()) as SearchResponse;

        if (!isCancelled) {
          setResults(Array.isArray(payload.results) ? payload.results : []);
          setTotalResults(validTotalResults(payload.totalResults));
          setPage(payload.page ?? 1);
          setTotalPages(Math.min(payload.totalPages ?? 1, 500));
          setStatus('success');
        }
      } catch (error) {
        if (!isCancelled) {
          setResults([]);
          setTotalResults(null);
          // The service's own error text is written for developers, so it is not shown.
          setErrorMessage(error instanceof RateLimitedError
            ? error.message
            : 'Movie search is unavailable right now.');
          setStatus('error');
        }
      }
    }

    void runSearch(submittedQuery);

    return () => {
      isCancelled = true;
      controller.abort();
      pagingRequest.current?.abort();
    };
  }, [searchNonce, submittedQuery]);

  async function loadMore() {
    if (isLoadingMore || page >= totalPages || status !== 'success') {
      return;
    }

    const controller = new AbortController();
    pagingRequest.current?.abort();
    pagingRequest.current = controller;
    setIsLoadingMore(true);
    setPagingError(null);

    try {
      const response = await fetch(
        `/api/movies/search?q=${encodeURIComponent(submittedQuery)}&page=${page + 1}`,
        { method: 'GET', cache: 'no-store', signal: controller.signal },
      );

      if (!response.ok) {
        throw await readRequestError(response);
      }

      const payload = (await response.json()) as SearchResponse;

      if (!controller.signal.aborted) {
        setResults((current) => {
          const seen = new Set(current.map((movie) => movie.tmdbId));
          const additional = (payload.results ?? []).filter((movie) => {
            if (seen.has(movie.tmdbId)) return false;
            seen.add(movie.tmdbId);
            return true;
          });
          return [...current, ...additional];
        });
        setPage(payload.page ?? page + 1);
        setTotalPages(Math.min(payload.totalPages ?? page + 1, 500));
        setTotalResults(validTotalResults(payload.totalResults));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setPagingError(error instanceof RateLimitedError
          ? error.message
          : 'Could not load more movies. Select Load more to try again.');
      }
    } finally {
      if (!controller.signal.aborted) setIsLoadingMore(false);
    }
  }

  const hasSearched = submittedQuery.length > 0;
  const resultCountLabel = getResultCountLabel(Math.max(totalResults ?? 0, results.length));
  const canAdd = isAuthenticated && editableWatchlists.length > 0;
  const signInHref = getWatchlistSignInHref(pathname, submittedQuery, listId);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Search"
        description={targetWatchlist
          ? `Find a movie and add it to ${targetWatchlist.name}.`
          : 'Find a movie and add it to one of your watchlists.'}
        back={targetWatchlist
          ? { href: `/watchlist/${targetWatchlist.id}`, label: targetWatchlist.name }
          : undefined}
      />

      <form
        role="search"
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();

          // Read the field itself: text typed before the page finished loading
          // is in the field but not yet in state.
          const typed = new FormData(event.currentTarget).get('q');
          const nextQuery = (typeof typed === 'string' ? typed : query).trim();

          placing.startOver();
          startTransition(() => {
            router.replace(getSearchHref(pathname, nextQuery, listId));
            setSubmittedQuery(nextQuery);
            setSearchNonce((current) => current + 1);
          });
        }}
      >
        <TextField
          label="Search for a movie"
          hideLabel
          type="search"
          name="q"
          placeholder="Search by title"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="flex-1"
        />
        <Button type="submit" variant="primary" className="sm:w-28">
          Search
        </Button>
      </form>

      <div className="min-w-0">
        <div aria-live="polite" aria-atomic="true" className="min-w-0 [overflow-wrap:anywhere]">
          {status === 'idle' ? (
            <EmptyState
              title="Find a movie"
              description="Enter a movie title above and select Search to see release dates and add movies to your watchlist."
            />
          ) : null}

          {status === 'loading' ? (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">Searching…</h2>
                <p className="mt-1 text-sm text-muted">
                  Looking up matches for{' '}
                  <span className="font-medium text-ink">{submittedQuery}</span>.
                </p>
              </div>
              <div aria-hidden="true" className="grid gap-4">
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="flex gap-4 rounded-xl border border-line bg-surface p-4 shadow-sm"
                  >
                    <Skeleton className="h-24 w-16 shrink-0" />
                    <div className="flex min-w-0 flex-1 flex-col gap-3 py-1">
                      <Skeleton className="h-5 w-1/2" />
                      <Skeleton className="h-4 w-1/4" />
                      <Skeleton className="h-4 w-5/6" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {status === 'error' ? (
            // The live region around this already announces it, so no alert role.
            <Alert
              tone="error"
              role={undefined}
              title="Search unavailable"
              action={(
                <Button
                  onClick={() => {
                    setStatus('loading');
                    setErrorMessage(null);
                    setSearchNonce((current) => current + 1);
                  }}
                >
                  Try again
                </Button>
              )}
            >
              <p>{errorMessage}</p>
              {errorMessage === TOO_MANY_LOOKUPS ? null : (
                <p className="mt-1">Try again, or search for another title.</p>
              )}
            </Alert>
          ) : null}

          {status === 'success' && hasSearched && results.length === 0 ? (
            <EmptyState
              title="No matches yet"
              description={(
                <>
                  No movies matched{' '}
                  <span className="font-medium text-ink">{submittedQuery}</span>.
                  Check the spelling or try another title or a broader search.
                </>
              )}
            />
          ) : null}

          {status === 'success' && results.length > 0 ? (
            <p className="sr-only">
              Search complete: {resultCountLabel} for {submittedQuery}.
            </p>
          ) : null}
        </div>

        {status === 'success' && results.length > 0 ? (
          <section aria-labelledby="search-results-title" className="flex min-w-0 flex-col gap-4">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2 id="search-results-title" className="text-lg font-semibold text-ink">
                Search results
              </h2>
              <p className="mt-1 text-sm text-muted">
                {resultCountLabel} for{' '}
                <span className="font-medium text-ink">{submittedQuery}</span>
              </p>
            </div>

            {!isAuthenticated ? (
              <p className="text-sm text-muted">
                <TextLink href={signInHref}>Sign in to add movies to your watchlist</TextLink>
              </p>
            ) : null}

            {isAuthenticated && !canAdd ? (
              <Alert role="note">
                {watchlistLoadFailed
                  ? 'We could not load your watchlists, so you cannot add movies right now. You can still search.'
                  : 'You can only view the watchlists shared with you, so you cannot add movies to them.'}
              </Alert>
            ) : null}

            {canAdd && readOnlyWatchlists.length > 0 ? (
              <p className="text-sm text-muted [overflow-wrap:anywhere]">
                You can view but not add to:{' '}
                {readOnlyWatchlists.map((watchlist) => watchlist.name).join(', ')}.
              </p>
            ) : null}

            {/* The badges show a change; this says it. */}
            <p role="status" className="sr-only">
              {lists.announcement}{placing.offer ? ' You can place it in the order.' : ''}
            </p>

            <ul className="grid gap-4">
              {results.map((movie) => (
                <SearchResult
                  key={movie.tmdbId}
                  isChoosing={choosingMovieId === movie.tmdbId}
                  lists={lists}
                  movie={movie}
                  onChoosingChange={(isChoosing) => {
                    setChoosingMovieId(isChoosing ? movie.tmdbId : null);
                  }}
                  placing={placing.offer?.item.movie.tmdbId === movie.tmdbId ? (
                    <PlaceMovie key={placing.offer.item.id} offer={placing.offer} onClose={placing.close} />
                  ) : null}
                  searchHref={getSearchHref(pathname, submittedQuery, listId)}
                  signInHref={isAuthenticated ? null : signInHref}
                  targetWatchlist={targetWatchlist}
                  watchlists={availableWatchlists}
                />
              ))}
            </ul>

            {pagingError ? <Alert tone="error">{pagingError}</Alert> : null}
            {page < totalPages ? (
              <Button
                onClick={() => {
                  void loadMore();
                }}
                disabled={isLoadingMore}
                fullWidth
                className="sm:w-auto sm:self-center"
              >
                {isLoadingMore ? 'Loading more…' : 'Load more'}
              </Button>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
