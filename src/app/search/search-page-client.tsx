'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  startTransition,
  useEffect,
  useRef,
  useState,
} from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { WatchlistSummary } from '../../lib/watchlist';
import type { NormalizedMovieSummary } from '../../lib/tmdb/client';
import {
  Alert,
  Button,
  ButtonLink,
  EmptyState,
  MovieCard,
  PageHeader,
  Select,
  Skeleton,
  TextField,
  TextLink,
} from '../ui';

type SearchStatus = 'idle' | 'loading' | 'success' | 'error';
export type WatchlistStatus = 'idle' | 'saving' | 'saved' | 'error';

interface WatchlistMutationState {
  status: WatchlistStatus;
  watchlistName?: string;
}

interface SearchResponse {
  results?: NormalizedMovieSummary[];
  page?: number;
  totalPages?: number;
  totalResults?: number;
  error?: string;
}

interface WatchlistResponse {
  error?: string;
  watchlist?: WatchlistSummary;
}

export interface SearchPageClientProps {
  availableWatchlists: WatchlistSummary[];
  initialQuery: string;
  isAuthenticated: boolean;
  watchlistLoadFailed?: boolean;
}

export function getSearchHref(pathname: string, query: string): string {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    return pathname;
  }

  return `${pathname}?q=${encodeURIComponent(trimmedQuery)}`;
}

export function getWatchlistSignInHref(
  pathname: string,
  submittedQuery: string,
): string {
  return `/sign-in?next=${encodeURIComponent(getSearchHref(pathname, submittedQuery))}`;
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

export function getWatchlistStatusMessage(
  state: WatchlistMutationState | undefined,
  targetWatchlistName: string | null,
): string {
  if (state?.status === 'error') {
    return 'Could not add this movie right now.';
  }

  if (state?.status === 'saved') {
    const watchlistName = state.watchlistName ?? targetWatchlistName;

    return watchlistName
      ? `Saved to ${watchlistName}.`
      : 'Saved to your watchlist.';
  }

  return '';
}

export function SearchPageClient({
  availableWatchlists,
  initialQuery,
  isAuthenticated,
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
  const readOnlyWatchlists = availableWatchlists.filter((watchlist) => !watchlist.canEdit);
  const [watchlistStatusByMovie, setWatchlistStatusByMovie] = useState<
    Record<number, WatchlistMutationState>
  >({});
  const [selectedWatchlistId, setSelectedWatchlistId] = useState<string>(() => {
    const personalWatchlist = editableWatchlists.find((watchlist) => watchlist.kind === 'personal');

    return personalWatchlist?.id ?? editableWatchlists[0]?.id ?? '';
  });

  useEffect(() => {
    const personalWatchlist = editableWatchlists.find((watchlist) => watchlist.kind === 'personal');
    const nextSelectedWatchlistId = personalWatchlist?.id ?? editableWatchlists[0]?.id ?? '';

    setSelectedWatchlistId((current) => (
      editableWatchlists.some((watchlist) => watchlist.id === current)
        ? current
        : nextSelectedWatchlistId
    ));
  }, [editableWatchlists]);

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

        const payload = (await response.json()) as SearchResponse;

        if (!response.ok) {
          throw new Error('Movie search request failed.');
        }

        if (!isCancelled) {
          setResults(Array.isArray(payload.results) ? payload.results : []);
          setTotalResults(validTotalResults(payload.totalResults));
          setPage(payload.page ?? 1);
          setTotalPages(Math.min(payload.totalPages ?? 1, 500));
          setStatus('success');
        }
      } catch {
        if (!isCancelled) {
          setResults([]);
          setTotalResults(null);
          // The service's own error text is written for developers, so it is not shown.
          setErrorMessage('Movie search is unavailable right now.');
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
      const payload = (await response.json()) as SearchResponse;

      if (!response.ok) {
        throw new Error(payload.error ?? 'Could not load more movies.');
      }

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
    } catch {
      if (!controller.signal.aborted) {
        setPagingError('Could not load more movies. Select Load more to try again.');
      }
    } finally {
      if (!controller.signal.aborted) setIsLoadingMore(false);
    }
  }

  async function addToWatchlist(tmdbId: number) {
    setWatchlistStatusByMovie((current) => ({
      ...current,
      [tmdbId]: {
        status: 'saving',
      },
    }));

    try {
      const body = selectedWatchlistId
        ? { tmdb_id: tmdbId, watchlist_id: selectedWatchlistId }
        : { tmdb_id: tmdbId };
      const response = await fetch('/api/watchlist', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      const payload = (await response.json()) as WatchlistResponse;

      if (!response.ok) {
        throw new Error(payload.error ?? 'Could not add this movie right now.');
      }

      setWatchlistStatusByMovie((current) => ({
        ...current,
        [tmdbId]: {
          status: 'saved',
          watchlistName: payload.watchlist?.name,
        },
      }));
    } catch {
      setWatchlistStatusByMovie((current) => ({
        ...current,
        [tmdbId]: {
          status: 'error',
        },
      }));
    }
  }

  const hasSearched = submittedQuery.length > 0;
  const resultCountLabel = getResultCountLabel(Math.max(totalResults ?? 0, results.length));
  const selectedWatchlist =
    editableWatchlists.find((watchlist) => watchlist.id === selectedWatchlistId) ?? null;
  const canAdd = isAuthenticated && editableWatchlists.length > 0;
  const signInHref = getWatchlistSignInHref(pathname, submittedQuery);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Search"
        description="Find a movie and add it to one of your watchlists."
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

          startTransition(() => {
            router.replace(getSearchHref(pathname, nextQuery));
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
              <p className="mt-1">Try again, or search for another title.</p>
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
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h2 id="search-results-title" className="text-lg font-semibold text-ink">
                  Search results
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {resultCountLabel} for{' '}
                  <span className="font-medium text-ink">{submittedQuery}</span>
                </p>
              </div>
              {canAdd ? (
                <Select
                  label="Save to"
                  value={selectedWatchlistId}
                  onChange={(event) => {
                    setSelectedWatchlistId(event.target.value);
                  }}
                  className="w-full sm:w-64"
                >
                  {editableWatchlists.map((watchlist) => (
                    <option key={watchlist.id} value={watchlist.id}>
                      {watchlist.name}
                    </option>
                  ))}
                </Select>
              ) : null}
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

            <ul className="grid gap-4">
              {results.map((movie) => {
                const watchlistState = watchlistStatusByMovie[movie.tmdbId];
                const watchlistStatus = watchlistState?.status ?? 'idle';
                const statusMessage = getWatchlistStatusMessage(
                  watchlistState,
                  selectedWatchlist?.name ?? null,
                );

                return (
                  <MovieCard
                    key={movie.tmdbId}
                    as="li"
                    title={movie.title}
                    posterPath={movie.posterPath}
                    releaseDate={formatReleaseDate(movie.releaseDate)}
                    overview={movie.overview ?? undefined}
                    actions={
                      canAdd ? (
                        <Button
                          fullWidth
                          onClick={() => {
                            void addToWatchlist(movie.tmdbId);
                          }}
                          disabled={watchlistStatus === 'saving' || !selectedWatchlist}
                        >
                          {watchlistStatus === 'saving'
                            ? 'Adding…'
                            : watchlistStatus === 'saved'
                              ? 'Added'
                              : 'Add to watchlist'}
                        </Button>
                      ) : !isAuthenticated ? (
                        <ButtonLink href={signInHref} fullWidth>
                          Sign in to add
                        </ButtonLink>
                      ) : undefined
                    }
                  >
                    {statusMessage ? (
                      <p
                        className={
                          watchlistStatus === 'error'
                            ? 'font-medium text-danger'
                            : 'font-medium text-success'
                        }
                      >
                        {statusMessage}
                      </p>
                    ) : null}
                  </MovieCard>
                );
              })}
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
