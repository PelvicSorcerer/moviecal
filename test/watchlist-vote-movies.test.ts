/** MOV-715: which movies a vote offers. MOV-745: how its result is ranked. MOV-720: by the list's orders. */
import { describe, expect, it } from 'vitest';

import { chooseMovies, rankMovies, toOfferedMovie } from '../src/lib/watchlist-vote/movies';
import type { WatchlistMovieRow } from '../src/lib/watchlist';
import { daysAgo, votableMovie } from './support/mocks/votes-world';

/** The first has been on the list longest. The list itself comes newest first. */
const items = (...movies: WatchlistMovieRow[]) => movies.map((movie, index) => ({
  added_at: `2026-01-${10 + index}T00:00:00+00:00`, id: `item-${index}`, movie,
})).reverse();
/** The first of these is first in the list's order. */
const placesOf = (...ids: number[]) =>
  new Map(ids.map((id, index) => [id, { order: 'list', position: index + 1 }] as const));
const choose = (
  movies: WatchlistMovieRow[], watched: number[] = [], offered: number[] = [], placed: number[] = [],
) =>
  chooseMovies({
    items: items(...movies),
    offeredTmdbIds: new Set(offered),
    places: placesOf(...placed),
    watchedMovieIds: new Set(watched),
  }).map(({ id }) => id);
const old = (...ids: number[]) => ids.map((id) => votableMovie(id));

describe('choosing movies for a vote', () => {
  it('offers eight, the longest on the list first', () => {
    expect(choose(old(5, 3, 9, 1, 7, 2, 8, 4, 6, 10))).toEqual([5, 3, 9, 1, 7, 2, 8, 4]);
  });

  it('goes by the order people made, then the longest on the list', () => {
    const movies = old(5, 3, 9, 1, 7, 2, 8, 4, 6, 10);
    expect(choose(movies, [], [], [10, 4, 6])).toEqual([10, 4, 6, 5, 3, 9, 1, 7]);
    expect(choose(movies, [], [], [10, 9, 8, 7, 6, 5, 4, 3, 2, 1])).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('offers no movie because of its place alone, and goes on with the next', () => {
    expect(choose([...old(1, 2, 3, 4), votableMovie(5, '2999-01-01')], [4], [603], [5, 4, 3, 2]))
      .toEqual([2, 1]);
  });

  it('goes by the moment a movie was added, however it is written', () => {
    const [first, second] = old(1, 2);
    expect(chooseMovies({
      items: [
        { added_at: '2026-01-01T01:00:00+00:00', id: 'a', movie: second },
        { added_at: '2026-01-01T02:00:00+02:00', id: 'b', movie: first },
      ],
      offeredTmdbIds: new Set(),
      places: new Map(),
      watchedMovieIds: new Set(),
    }).map(({ id }) => id)).toEqual([1, 2]);
  });

  it('leaves out movies that are playing, not out yet, or without a release date', () => {
    const theaterCheck = {
      checkedAt: new Date().toISOString(), playingTmdbIds: new Set([601]), unmatchedTitles: new Set<string>(),
    };
    expect(choose([
      votableMovie(1), votableMovie(2, '2999-01-01'), votableMovie(3, null), votableMovie(4, daysAgo(10)),
    ].map((movie) => ({ ...movie, theater_check: theaterCheck })))).toEqual([4]);
  });

  it('goes by a movie’s dates while no check can tell', () => {
    expect(choose([votableMovie(1, daysAgo(60)), votableMovie(2, daysAgo(100))])).toEqual([2]);
  });

  it('offers a new movie that only came out for watching at home', () => {
    const released = daysAgo(3);
    const atHome = (type: number) => ({
      ...votableMovie(type, released),
      raw_json: { release_dates: { results: [
        { iso_3166_1: 'US', release_dates: [{ release_date: `${released}T00:00:00.000Z`, type }] },
      ] } },
    });
    // 3 is a wide release in theaters, and 4 a digital one.
    expect(choose([atHome(3), atHome(4)])).toEqual([4]);
  });

  it('leaves out what anyone voting has watched and what was offered before', () => {
    expect(choose(old(1, 2, 3, 4), [2], [603])).toEqual([1, 4]);
    expect(choose(old(1, 2), [1], [602])).toEqual([]);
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
