'use client';

import { useState } from 'react';

import { RateLimitedError, readRequestError } from '../../../lib/api/rate-limit';
import { formatReleaseDate } from '../../../lib/format-release-date';
import type { NormalizedMovieSummary } from '../../../lib/tmdb/client';
import { MAX_IMPORT_SUGGESTIONS } from '../../../lib/watchlist/import';
import { Button, MovieCard, TextField } from '../../ui';

/** Suggestions for one pasted line, with a search box for when none is right. */
export function MoviePicker({
  initialQuery,
  suggestions,
  onPick,
}: {
  initialQuery: string;
  suggestions: NormalizedMovieSummary[];
  onPick: (movie: NormalizedMovieSummary) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [found, setFound] = useState<NormalizedMovieSummary[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [message, setMessage] = useState('');
  const options = found ?? suggestions;

  async function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!query.trim()) return;

    setIsSearching(true);
    setMessage('');

    try {
      const response = await fetch(`/api/movies/search?q=${encodeURIComponent(query.trim())}`, {
        cache: 'no-store',
      });

      if (!response.ok) throw await readRequestError(response);

      const payload = (await response.json()) as { results?: NormalizedMovieSummary[] };
      const results = (payload.results ?? []).slice(0, MAX_IMPORT_SUGGESTIONS * 2);
      setFound(results);
      setMessage(results.length === 0 ? 'No movies matched that search.' : '');
    } catch (error) {
      setMessage(error instanceof RateLimitedError
        ? error.message
        : 'Movie search is unavailable right now. Try again.');
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {options.length > 0 ? (
        <ul className="divide-y divide-line border-l-2 border-line pl-3">
          {options.map((movie) => (
            <MovieCard
              key={movie.tmdbId}
              as="li"
              variant="row"
              headingLevel={4}
              title={movie.title}
              posterPath={movie.posterPath}
              releaseDate={formatReleaseDate(movie.releaseDate)}
              overview={movie.overview ?? undefined}
              actions={(
                <Button
                  fullWidth
                  aria-label={`Choose ${movie.title}, ${formatReleaseDate(movie.releaseDate)}`}
                  onClick={() => onPick(movie)}
                >
                  Choose
                </Button>
              )}
            />
          ))}
        </ul>
      ) : null}
      <p role="status" className="text-sm text-muted empty:hidden">
        {message || (options.length === 0 ? 'No suggestions. Try another search.' : '')}
      </p>
      <form role="search" className="flex gap-2" onSubmit={(e) => void search(e)}>
        <TextField
          label={`Search for “${initialQuery}”`}
          hideLabel
          type="search"
          placeholder="Search for another movie"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1"
        />
        <Button type="submit" disabled={isSearching}>
          {isSearching ? 'Searching…' : 'Search'}
        </Button>
      </form>
    </div>
  );
}
