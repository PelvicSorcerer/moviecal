import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearTMDbResponseCache,
  getMovieDetails,
  getMoviePageDetails,
} from '../src/lib/tmdb/client';

const MATRIX = {
  id: 603,
  title: 'The Matrix',
  release_date: '1999-03-31',
  poster_path: '/matrix.jpg',
  overview: 'A hacker discovers the truth.',
  imdb_id: 'tt0133093',
  runtime: 136,
  genres: [{ id: 28, name: 'Action' }, { id: 878, name: 'Science Fiction' }],
  credits: {
    cast: [
      { name: 'Keanu Reeves', character: 'Neo', order: 0, profile_path: '/keanu.jpg' },
      { name: 'Carrie-Anne Moss', character: '', order: 1, profile_path: null },
    ],
    crew: [
      { name: 'Bill Pope', department: 'Camera', job: 'Director of Photography' },
      { name: 'Lana Wachowski', department: 'Directing', job: 'Director' },
      { name: 'Lana Wachowski', department: 'Writing', job: 'Writer' },
      { name: 'Lilly Wachowski', department: 'Directing', job: 'Director' },
    ],
  },
  videos: { results: [video('vKQi3bBA1y8')] },
  release_dates: {
    results: [
      { iso_3166_1: 'DE', release_dates: [{ release_date: '1999-06-17T00:00:00.000Z', type: 3 }] },
      { iso_3166_1: 'US', release_dates: [{ release_date: '1999-03-31T00:00:00.000Z', type: 3 }] },
    ],
  },
};

function video(key: unknown, overrides: Record<string, unknown> = {}) {
  return { key, official: true, site: 'YouTube', type: 'Trailer', ...overrides };
}

function answerWith(payload: unknown) {
  return vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify(payload)));
}

const read = (payload: unknown) => getMoviePageDetails(603, answerWith(payload), { cache: null });

beforeEach(() => {
  clearTMDbResponseCache();
  vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('movie page details from TMDb', () => {
  it('reads every field from one request', async () => {
    const fetchMock = answerWith(MATRIX);

    await expect(getMoviePageDetails(603, fetchMock)).resolves.toEqual({
      tmdbId: 603,
      title: 'The Matrix',
      releaseDate: '1999-03-31',
      posterPath: '/matrix.jpg',
      overview: 'A hacker discovers the truth.',
      imdbId: 'tt0133093',
      runtimeMinutes: 136,
      showtimesDates: { from: '1999-03-01', until: '1999-06-29' },
      genres: ['Action', 'Science Fiction'],
      directors: ['Lana Wachowski', 'Lilly Wachowski'],
      cast: [
        { name: 'Keanu Reeves', character: 'Neo', profilePath: '/keanu.jpg' },
        { name: 'Carrie-Anne Moss', character: null, profilePath: null },
      ],
      trailerUrl: 'https://www.youtube.com/watch?v=vKQi3bBA1y8',
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.pathname).toBe('/3/movie/603');
    expect(url.searchParams.get('append_to_response')).toBe('credits,videos,release_dates');
  });

  it.each([
    ['missing', {}],
    ['blank', {
      release_date: '', poster_path: null, overview: '', imdb_id: '', runtime: 0,
      genres: [], credits: { cast: [], crew: [] }, videos: { results: [] },
    }],
    ['malformed', {
      release_date: 7, poster_path: 7, overview: [], imdb_id: 'nm0000206', runtime: '136',
      genres: 'Action', credits: { cast: [null, 'Neo', { name: ' ' }], crew: {} }, videos: [],
    }],
  ])('leaves %s values empty', async (_case, values) => {
    await expect(read({ id: 603, title: 'The Matrix', ...values })).resolves.toEqual({
      tmdbId: 603,
      title: 'The Matrix',
      releaseDate: null,
      posterPath: null,
      overview: null,
      imdbId: null,
      runtimeMinutes: null,
      showtimesDates: null,
      genres: [],
      directors: [],
      cast: [],
      trailerUrl: null,
    });
  });

  it('keeps the first 15 cast members in order', async () => {
    const names = Array.from({ length: 20 }, (_, index) => `Actor ${index}`);
    const { cast } = await read({ ...MATRIX, credits: { cast: names.map((name) => ({ name })) } });

    expect(cast.map(({ name }) => name)).toEqual(names.slice(0, 15));
  });

  it.each([
    ['an official trailer over an earlier unofficial one',
      [video('unofficial1', { official: false }), video('official-01')], 'official-01'],
    ['an unofficial trailer when there is no other',
      [video('teaser-0001', { type: 'Teaser' }), video('unofficial1', { official: false })],
      'unofficial1'],
    ['a well-formed id over a malformed one',
      [video('abc&list=evil'), video(null), video('official-01')], 'official-01'],
    ['nothing from another site', [video('76979871abc', { site: 'Vimeo' })], null],
    ['nothing with only malformed ids', [video('short'), video('official-01\n')], null],
  ])('picks %s', async (_case, results, id) => {
    const { trailerUrl } = await read({ ...MATRIX, videos: { results } });

    expect(trailerUrl).toBe(id && `https://www.youtube.com/watch?v=${id}`);
  });

  it('rejects an answer that is not a movie', async () => {
    await expect(read({ credits: {} })).rejects.toMatchObject({
      message: 'TMDb returned an invalid response.', status: 502,
    });
  });

  it('never shares an answer with the details that get stored', async () => {
    const { credits: _credits, videos: _videos, ...plain } = MATRIX;
    const fetchMock = vi.fn(async (url: URL | RequestInfo) => new Response(JSON.stringify(
      String(url).includes('credits') ? MATRIX : plain,
    )));

    await getMoviePageDetails(603, fetchMock);
    const { rawJson } = await getMovieDetails(603, fetchMock);
    await getMoviePageDetails(603, fetchMock);

    // Only the US releases are worth storing.
    expect(rawJson).toEqual({
      ...plain, release_dates: { results: [MATRIX.release_dates.results[1]] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
