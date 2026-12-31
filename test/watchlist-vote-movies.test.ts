/** MOV-715 and MOV-776: which movies a vote offers. MOV-745: how its result is ranked. MOV-720: by the list's orders. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HomeViewing } from '../src/lib/tmdb/client';
import { LOOKUPS_TAKE_AT_MOST_MS, chooseMovies, rankMovies, toOfferedMovie } from '../src/lib/watchlist-vote/movies';
import type { WatchlistMovieRow } from '../src/lib/watchlist';
import { daysAgo, votableMovie } from './support/mocks/votes-world';

/** The first has been on the list longest. The list itself comes newest first. */
const items = (...movies: WatchlistMovieRow[]) => movies.map((movie, index) => ({
  added_at: `2026-01-${10 + index}T00:00:00+00:00`, id: `item-${index}`, movie,
})).reverse();
/** The first of these is first in the list's order. */
const placesOf = (...ids: number[]) =>
  new Map(ids.map((id, index) => [id, { order: 'list', position: index + 1 }] as const));
const cannotAsk = async (): Promise<HomeViewing> => { throw new Error('TMDb is down.'); };
const choose = async (
  movies: WatchlistMovieRow[], watched: number[] = [], offered: number[] = [], placed: number[] = [],
  lookUpAtHome: (tmdbId: number) => Promise<HomeViewing> = cannotAsk,
) =>
  (await chooseMovies({
    items: items(...movies),
    lookUpAtHome,
    offeredTmdbIds: new Set(offered),
    places: placesOf(...placed),
    watchedMovieIds: new Set(watched),
  })).map(({ id }) => id);
const old = (...ids: number[]) => ids.map((id) => votableMovie(id));

describe('choosing movies for a vote', () => {
  it('offers eight, the longest on the list first', async () => {
    expect(await choose(old(5, 3, 9, 1, 7, 2, 8, 4, 6, 10))).toEqual([5, 3, 9, 1, 7, 2, 8, 4]);
  });

  it('goes by the order people made, then the longest on the list', async () => {
    const movies = old(5, 3, 9, 1, 7, 2, 8, 4, 6, 10);
    expect(await choose(movies, [], [], [10, 4, 6])).toEqual([10, 4, 6, 5, 3, 9, 1, 7]);
    expect(await choose(movies, [], [], [10, 9, 8, 7, 6, 5, 4, 3, 2, 1])).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('offers no movie because of its place alone, and goes on with the next', async () => {
    expect(await choose([...old(1, 2, 3, 4), votableMovie(5, '2999-01-01')], [4], [603], [5, 4, 3, 2]))
      .toEqual([2, 1]);
  });

  it('goes by the moment a movie was added, however it is written', async () => {
    const [first, second] = old(1, 2);
    expect((await chooseMovies({
      items: [
        { added_at: '2026-01-01T01:00:00+00:00', id: 'a', movie: second },
        { added_at: '2026-01-01T02:00:00+02:00', id: 'b', movie: first },
      ],
      lookUpAtHome: cannotAsk,
      offeredTmdbIds: new Set(),
      places: new Map(),
      watchedMovieIds: new Set(),
    })).map(({ id }) => id)).toEqual([1, 2]);
  });

  it('leaves out movies that are playing, not out yet, or without a release date', async () => {
    const theaterCheck = {
      checkedAt: new Date().toISOString(), playingTmdbIds: new Set([601]), unmatchedTitles: new Set<string>(),
    };
    expect(await choose([
      votableMovie(1), votableMovie(2, '2999-01-01'), votableMovie(3, null), votableMovie(4, daysAgo(10)),
    ].map((movie) => ({ ...movie, theater_check: theaterCheck })))).toEqual([4]);
  });

  it('goes by a movie’s dates while no check can tell', async () => {
    expect(await choose([votableMovie(1, daysAgo(60)), votableMovie(2, daysAgo(100))])).toEqual([2]);
  });

  it('offers a new movie that only came out for watching at home', async () => {
    const released = daysAgo(3);
    const atHome = (type: number) => ({
      ...votableMovie(type, released),
      raw_json: { release_dates: { results: [
        { iso_3166_1: 'US', release_dates: [{ release_date: `${released}T00:00:00.000Z`, type }] },
      ] } },
    });
    // 3 is a wide release in theaters, and 4 a digital one.
    expect(await choose([atHome(3), atHome(4)])).toEqual([4]);
  });

  it('leaves out what anyone voting has watched and what was offered before', async () => {
    expect(await choose(old(1, 2, 3, 4), [2], [603])).toEqual([1, 4]);
    expect(await choose(old(1, 2), [1], [602])).toEqual([]);
  });

  it('gives the running time and genres when they are known', () => {
    expect(toOfferedMovie(votableMovie(1), new Map())).toMatchObject({
      genres: ['Drama'], movie: { id: 1, tmdbId: 601 }, place: null, runtimeMinutes: 91,
    });
    expect(toOfferedMovie({ ...votableMovie(1), raw_json: null }, new Map()))
      .toMatchObject({ genres: [], runtimeMinutes: null });
  });

  it('says where a movie is in the order, when somebody placed it', () => {
    expect(toOfferedMovie(votableMovie(1), placesOf(2, 1)).place).toEqual({ order: 'list', position: 2 });
    expect(toOfferedMovie(votableMovie(3), placesOf(2, 1)).place).toBeNull();
  });
});

/** Out for a month, so it may have showtimes unless a check says otherwise. */
const recent = (id: number, playing = true): WatchlistMovieRow => ({
  ...votableMovie(id, daysAgo(30)),
  theater_check: {
    checkedAt: new Date().toISOString(), playingTmdbIds: new Set(playing ? [600 + id] : []),
    unmatchedTitles: new Set<string>(),
  },
});
const nowhere: HomeViewing = { firstHomeRelease: null, isSold: false, isWatchable: false };

describe('choosing movies that can be watched at home', () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each<[string, Partial<HomeViewing>, number[]]>([
    ['can be streamed, rented or watched free', { isWatchable: true }, [1, 2]],
    ['came out at home today', { firstHomeRelease: daysAgo(0) }, [1, 2]],
    ['comes out at home tomorrow', { firstHomeRelease: daysAgo(-1) }, []],
    ['can only be ordered ahead', { firstHomeRelease: daysAgo(-5), isSold: true }, []],
    ['is only for sale, without a date', { isSold: true }, []],
    ['is nowhere', {}, []],
  ])('goes by TMDb for a movie that %s, in theaters or not', async (_case, viewing, offered) => {
    const lookUp = async () => ({ ...nowhere, ...viewing });
    expect(await choose([recent(1), recent(2, false)], [], [], [], lookUp)).toEqual(offered);
  });

  it('offers an old movie that is only for sale', async () => {
    const lookUp = async () => ({ ...nowhere, isSold: true });
    expect(await choose([
      votableMovie(1, daysAgo(364)), votableMovie(2, daysAgo(365)),
    ], [], [], [], lookUp)).toEqual([2]);
  });

  it('goes by showtimes only for the movie TMDb gave no answer about', async () => {
    const lookUp = async (tmdbId: number) => (tmdbId === 603 ? { ...nowhere, isWatchable: true } : cannotAsk());
    expect(await choose([recent(1), recent(2, false), recent(3)], [], [], [], lookUp)).toEqual([2, 3]);
  });

  it('asks eight at a time, best first, and stops once there are eight', async () => {
    const lookUp = vi.fn(async (tmdbId: number) => ({ ...nowhere, isWatchable: tmdbId > 602 }));
    const movies = [...old(...Array.from({ length: 30 }, (_, index) => index + 1)), votableMovie(31, '2999-01-01')];
    expect(await choose(movies, [4], [605], [30], lookUp)).toEqual([30, 3, 6, 7, 8, 9, 10, 11]);
    expect(lookUp.mock.calls.map(([tmdbId]) => tmdbId - 600))
      .toEqual([30, 1, 2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it('waits a few seconds in all, then goes by showtimes without asking more', async () => {
    vi.useFakeTimers();
    const lookUp = vi.fn(() => new Promise<HomeViewing>(() => {}));
    const playing = Array.from({ length: 9 }, (_, index) => recent(index + 1));
    const chosen = choose([...playing, recent(10, false)], [], [], [], lookUp);
    await vi.advanceTimersByTimeAsync(LOOKUPS_TAKE_AT_MOST_MS);
    expect(await chosen).toEqual([10]);
    expect(lookUp).toHaveBeenCalledTimes(8);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('ranking a vote', () => {
  const rank = (...totals: Array<[yes: number, fine: number, no: number]>) => {
    const { movies, nothingSuitsEveryone } = rankMovies(
      totals.map(([yes, fine, no], index) => ({ fine, no, tmdbId: index + 1, yes })),
    );
    return [movies.map(({ tmdbId }) => tmdbId), nothingSuitsEveryone];
  };

  it('with two people, puts what nobody turned down first, then most yes, then as offered', () => {
    expect(rank([1, 0, 1], [0, 2, 0], [1, 1, 0], [2, 0, 0], [1, 1, 0])).toEqual([[4, 3, 5, 2, 1], false]);
  });

  it('with four people, never puts three yes and a no above four times fine', () => {
    expect(rank([3, 0, 1], [0, 4, 0], [2, 0, 2], [2, 2, 0])).toEqual([[4, 2, 1, 3], false]);
  });

  it('says when someone turned down every movie, and still ranks them', () => {
    expect(rank([0, 1, 1], [1, 0, 1])).toEqual([[2, 1], true]);
  });
});
