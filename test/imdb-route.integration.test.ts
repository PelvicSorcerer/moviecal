import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../src/app/api/movies/imdb/[tmdbId]/route';
import { getMovieDetails } from '../src/lib/tmdb/client';

vi.mock('../src/lib/tmdb/client', () => ({ getMovieDetails: vi.fn() }));

const details = vi.mocked(getMovieDetails);

function open(tmdbId: string, query = '') {
  return GET(new Request(`http://localhost/api/movies/imdb/${tmdbId}${query}`), {
    params: Promise.resolve({ tmdbId }),
  });
}

function found(imdbId: string | null) {
  details.mockResolvedValue({
    tmdbId: 27205,
    title: 'Inception',
    releaseDate: null,
    posterPath: null,
    overview: null,
    rawJson: { imdb_id: imdbId },
  });
}

describe('GET /api/movies/imdb/[tmdbId]', () => {
  beforeEach(() => {
    details.mockReset();
  });

  it('redirects to the movie on IMDb', async () => {
    found('tt1375666');

    const response = await open('27205');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://www.imdb.com/title/tt1375666/');
    expect(details).toHaveBeenCalledWith(27205);
  });

  it('searches IMDb by title when there is no id', async () => {
    found(null);

    const response = await open('27205', '?title=Other');

    expect(response.headers.get('location')).toBe('https://www.imdb.com/find/?s=tt&q=Inception');
  });

  it('searches IMDb with the given title when the lookup fails', async () => {
    details.mockRejectedValue(new Error('down'));

    const response = await open('27205', `?title=${encodeURIComponent('https://evil.example/?a&b')}`);

    expect(response.headers.get('location')).toBe(
      'https://www.imdb.com/find/?s=tt&q=https%3A%2F%2Fevil.example%2F%3Fa%26b',
    );
  });

  it.each(['abc', '0', '-1', '1.5', '99999999999999999999'])('rejects the id %s', async (tmdbId) => {
    const response = await open(tmdbId);

    expect(response.status).toBe(400);
    expect(response.headers.get('location')).toBeNull();
    expect(details).not.toHaveBeenCalled();
  });
});
