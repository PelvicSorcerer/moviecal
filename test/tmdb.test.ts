import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as searchRoute } from '../src/app/api/movies/search/route';
import {
  clearTMDbResponseCache,
  getMovieDetails,
  searchMovies,
  searchMoviesPage,
  TMDbRequestError,
} from '../src/lib/tmdb/client';
import { getServerTMDbEnv, TMDbEnvironmentError } from '../src/lib/tmdb/env';

const originalEnv = { ...process.env };

afterEach(() => {
  clearTMDbResponseCache();
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

function setValidTMDbEnv(): void {
  process.env.TMDB_API_KEY = 'tmdb-key-for-tests';
}

describe('TMDb environment validation', () => {
  it('reads the server-only TMDb key', () => {
    setValidTMDbEnv();

    expect(getServerTMDbEnv()).toEqual({
      apiKey: 'tmdb-key-for-tests',
    });
  });

  it('rejects placeholder TMDb values', () => {
    process.env.TMDB_API_KEY = 'your-tmdb-api-key';

    expect(() => getServerTMDbEnv()).toThrowError(TMDbEnvironmentError);
    expect(() => getServerTMDbEnv()).toThrowError(/placeholder value/);
  });
});

describe('TMDb wrapper', () => {
  it('threads the requested page through TMDb and normalizes paging metadata', async () => {
    setValidTMDbEnv();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      results: [{ id: 603, title: 'The Matrix' }], page: 2, total_pages: 8, total_results: 153,
    }));

    await expect(searchMoviesPage(' matrix ', 2, fetchMock)).resolves.toMatchObject({
      results: [{ tmdbId: 603, title: 'The Matrix' }], page: 2, totalPages: 8, totalResults: 153,
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('query')).toBe('matrix');
  });

  it.each([
    [{}, 1, 1],
    [{ page: 1, total_pages: 0 }, 1, 0],
    [{ page: 1, total_pages: 900 }, 1, 500],
    [{ page: -1, total_pages: 'invalid' }, 1, 1],
  ])('handles missing, empty and bounded paging metadata: %j', async (metadata, page, totalPages) => {
    setValidTMDbEnv();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ results: [], ...metadata }));
    await expect(searchMoviesPage('matrix', 1, fetchMock)).resolves.toEqual({
      results: [], page, totalPages, totalResults: 0,
    });
  });

  it.each([
    [undefined, 1],
    [-1, 1],
    ['many', 1],
    [1.5, 1],
    [0, 0],
  ])('normalizes total_results %s to %i', async (totalResults, expected) => {
    setValidTMDbEnv();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      results: [{ id: 603, title: 'The Matrix' }], total_results: totalResults,
    }));
    await expect(searchMoviesPage('matrix', 1, fetchMock)).resolves.toMatchObject({
      totalResults: expected,
    });
  });

  it.each([0, 501, 1.5, NaN])('rejects an invalid provider page %s before fetching', async (page) => {
    const fetchMock = vi.fn();
    await expect(searchMoviesPage('matrix', page, fetchMock)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('a search with "and" between words', () => {
    const typed = [{ id: 58431, title: 'Pride and Prejudice and Zombies' }, { id: 43818, title: 'Pride and Prejudice' }];
    const withoutAnd = [{ id: 4348, title: 'Pride & Prejudice' }, ...typed, { id: 452833, title: 'Mr. Pride VS Miss. Prejudice' }];
    const answer = (totalPages: number) => vi.fn(async (input: string | URL | Request) => {
      const query = new URL(String(input)).searchParams.get('query');
      const results = query === 'pride prejudice' ? withoutAnd : typed;
      return Response.json({
        results, page: 1, total_pages: totalPages, total_results: totalPages > 1 ? 25 : results.length,
      });
    });

    it.each([[1, 3], [2, 25]])('adds the "&" film to page 1 of %i', async (totalPages, totalResults) => {
      setValidTMDbEnv();
      const fetchMock = answer(totalPages);

      const found = await searchMoviesPage('pride and prejudice', 1, fetchMock);

      expect(found.results.map(({ tmdbId }) => tmdbId)).toEqual([4348, 58431, 43818]);
      expect(found).toMatchObject({ page: 1, totalPages, totalResults });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('gives the array-only search the same films', async () => {
      setValidTMDbEnv();
      await expect(searchMovies('pride and prejudice', answer(2))).resolves.toMatchObject([
        { tmdbId: 4348 }, { tmdbId: 58431 }, { tmdbId: 43818 },
      ]);
    });

    it.each([['pride and prejudice', 2], ['pride & prejudice', 1], ['pride and', 1]])(
      'searches once for %j page %i',
      async (query, page) => {
        setValidTMDbEnv();
        const fetchMock = answer(2);
        await searchMoviesPage(query, page, fetchMock);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      },
    );

    it('keeps the typed results when the other search fails', async () => {
      setValidTMDbEnv();
      const fetchMock = vi.fn(async (input: string | URL | Request) => (
        new URL(String(input)).searchParams.get('query') === 'pride prejudice'
          ? new Response(null, { status: 400 })
          : Response.json({ results: typed, page: 1, total_pages: 1, total_results: 2 })
      ));
      await expect(searchMoviesPage('pride and prejudice', 1, fetchMock)).resolves.toMatchObject({
        results: [{ tmdbId: 58431 }, { tmdbId: 43818 }], totalResults: 2,
      });
    });

    it('fails when the typed search fails', async () => {
      setValidTMDbEnv();
      const fetchMock = vi.fn(async (input: string | URL | Request) => (
        new URL(String(input)).searchParams.get('query') === 'pride prejudice'
          ? Response.json({ results: withoutAnd })
          : new Response(null, { status: 400 })
      ));
      await expect(searchMoviesPage('pride and prejudice', 1, fetchMock)).rejects.toMatchObject({ status: 502 });
    });
  });

  it('normalizes search results from TMDb', async () => {
    setValidTMDbEnv();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              id: 603,
              title: 'The Matrix',
              release_date: '1999-03-31',
              poster_path: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
              overview: 'A hacker discovers the truth.',
            },
            {
              id: 999,
              title: '  ',
              release_date: 'invalid-date',
            },
          ],
        }),
      ),
    );

    await expect(searchMovies('matrix', fetchMock)).resolves.toEqual([
      {
        tmdbId: 603,
        title: 'The Matrix',
        releaseDate: '1999-03-31',
        posterPath: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
        overview: 'A hacker discovers the truth.',
      },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/3/search/movie');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'api_key=tmdb-key-for-tests',
    );
  });

  it('discards search results with malformed TMDb ids', async () => {
    setValidTMDbEnv();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { id: 603, title: 'The Matrix' },
            { id: 0, title: 'Zero Id' },
            { id: -1, title: 'Negative Id' },
            { id: 1.5, title: 'Fractional Id' },
            { id: Number.NaN, title: 'NaN Id' },
            { id: Number.POSITIVE_INFINITY, title: 'Infinite Id' },
          ],
        }),
      ),
    );

    await expect(searchMovies('matrix', fetchMock)).resolves.toEqual([
      {
        tmdbId: 603,
        title: 'The Matrix',
        releaseDate: null,
        posterPath: null,
        overview: null,
      },
    ]);
  });

  it('normalizes movie details for later watchlist caching', async () => {
    setValidTMDbEnv();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 603,
          title: 'The Matrix',
          release_date: '1999-03-31',
          poster_path: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
          overview: 'A hacker discovers the truth.',
        }),
      ),
    );

    await expect(getMovieDetails(603, fetchMock)).resolves.toEqual({
      tmdbId: 603,
      title: 'The Matrix',
      releaseDate: '1999-03-31',
      posterPath: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
      overview: 'A hacker discovers the truth.',
      rawJson: {
        id: 603,
        title: 'The Matrix',
        release_date: '1999-03-31',
        poster_path: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
        overview: 'A hacker discovers the truth.',
      },
    });

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/3/movie/603');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'api_key=tmdb-key-for-tests',
    );
  });

  it('maps upstream failures to safe errors without leaking the TMDb key', async () => {
    process.env.TMDB_API_KEY = 'super-secret-tmdb-key';

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"status_message":"Invalid API key: super-secret-tmdb-key"}', {
        status: 500,
      }),
    );

    await expect(searchMovies('matrix', fetchMock)).rejects.toMatchObject({
      name: 'TMDbRequestError',
      message: 'TMDb request failed.',
      status: 502,
    });

    await expect(searchMovies('matrix', fetchMock)).rejects.not.toThrow(
      /super-secret-tmdb-key/,
    );
  });

  it('rejects invalid movie ids before calling TMDb', async () => {
    await expect(getMovieDetails(0)).rejects.toMatchObject<TMDbRequestError>({
      message: 'A valid TMDb movie id is required.',
      status: 400,
    });
  });

  it.each([
    ['1999-03-31', '1999-03-31'],
    ['2020-02-29', '2020-02-29'],
    ['  1999-03-31  ', '1999-03-31'],
    ['2023-02-30', null],
    ['2023-04-31', null],
    ['2023-13-01', null],
    ['2023-00-10', null],
    ['2023-02-29', null],
    ['1900-02-29', null],
    ['invalid-date', null],
  ])(
    'normalizes release_date %s to %s',
    async (releaseDate, expectedReleaseDate) => {
      setValidTMDbEnv();

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            id: 603,
            title: 'The Matrix',
            release_date: releaseDate,
          }),
        ),
      );

      await expect(getMovieDetails(603, fetchMock)).resolves.toMatchObject({
        releaseDate: expectedReleaseDate,
      });
    },
  );
});

describe('movie search route', () => {
  it.each(['', '0', '-1', '501', '1.5', 'abc', '1e2', 'Infinity', ' 2 ', '2.0']) (
    'returns the existing error shape for invalid page %j', async (page) => {
      const response = await searchRoute(new Request(
        `https://moviecal.test/api/movies/search?q=matrix&page=${encodeURIComponent(page)}`,
      ));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        error: 'Page must be an integer between 1 and 500.',
      });
    },
  );

  it('returns 400 when q is missing', async () => {
    const response = await searchRoute(
      new Request('https://moviecal.test/api/movies/search'),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Search query "q" is required.',
    });
  });

  it('returns normalized TMDb search results', async () => {
    setValidTMDbEnv();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            results: [
              {
                id: 550,
                title: 'Fight Club',
                release_date: '1999-10-15',
                poster_path: '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
                overview: 'Mischief and mayhem.',
              },
            ],
          }),
        ),
      ),
    );

    const response = await searchRoute(
      new Request('https://moviecal.test/api/movies/search?q=fight%20club'),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      page: 1,
      totalPages: 1,
      totalResults: 1,
      results: [
        {
          tmdbId: 550,
          title: 'Fight Club',
          releaseDate: '1999-10-15',
          posterPath: '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
          overview: 'Mischief and mayhem.',
        },
      ],
    });
  });

  it('returns a safe 503 when TMDb is not configured', async () => {
    delete process.env.TMDB_API_KEY;

    const response = await searchRoute(
      new Request('https://moviecal.test/api/movies/search?q=matrix'),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'Movie search is unavailable until TMDb is configured.',
    });
  });
});
