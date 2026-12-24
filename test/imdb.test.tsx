// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ImdbLink } from '../src/app/imdb-link';
import { imdbLinkHref, imdbSearchUrl, readImdbId } from '../src/lib/imdb';
import { mapWatchlistRow } from '../src/lib/watchlist/items';

const row = (rawJson: Record<string, string | null>) => ({
  id: 'item-1',
  added_at: '2026-01-01T00:00:00Z',
  movie: {
    id: 1,
    tmdb_id: 27205,
    title: 'Inception',
    release_date: '2010-07-16',
    updated_at: '2026-01-01T00:00:00Z',
    raw_json: rawJson,
  },
});

describe('IMDb links', () => {
  it('accepts only IMDb movie ids', () => {
    expect(readImdbId('tt1375666')).toBe('tt1375666');
    for (const value of ['', 'nm0000138', 'tt1375666/../x', 1375666, null, undefined]) {
      expect(readImdbId(value)).toBeUndefined();
    }
  });

  it('goes straight to IMDb when the id is stored, and through our route when not', () => {
    const { movie } = mapWatchlistRow(row({ imdb_id: 'tt1375666' }));
    expect(imdbLinkHref(movie)).toBe('https://www.imdb.com/title/tt1375666/');

    const unknown = mapWatchlistRow(row({ imdb_id: null })).movie;
    expect(unknown).not.toHaveProperty('imdbId');
    expect(imdbLinkHref(unknown)).toBe('/api/movies/imdb/27205?title=Inception');
  });

  it('falls back to the IMDb home page without a title', () => {
    expect(imdbSearchUrl('')).toBe('https://www.imdb.com/');
  });

  it('names the movie and opens it in a new tab', () => {
    render(<ImdbLink movie={{ imdbId: 'tt1375666', title: 'Inception', tmdbId: 27205 }} />);

    const link = screen.getByRole('link', { name: 'IMDb (Inception, opens in a new tab)' });

    expect(link.getAttribute('href')).toBe('https://www.imdb.com/title/tt1375666/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
