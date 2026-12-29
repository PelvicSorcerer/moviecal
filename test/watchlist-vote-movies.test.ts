/** MOV-715: which movies a vote offers. */
import { describe, expect, it } from 'vitest';

import { chooseMovies, toOfferedMovie } from '../src/lib/watchlist-vote/movies';
import type { WatchlistMovieRow } from '../src/lib/watchlist';
import { daysAgo, votableMovie } from './support/mocks/votes-world';

/** The first has been on the list longest. The list itself comes newest first. */
const items = (...movies: WatchlistMovieRow[]) => movies.map((movie, index) => ({
  added_at: `2026-01-${10 + index}T00:00:00+00:00`, id: `item-${index}`, movie,
})).reverse();
const choose = (movies: WatchlistMovieRow[], watched: number[] = [], offered: number[] = []) =>
  chooseMovies({
    items: items(...movies), offeredTmdbIds: new Set(offered), watchedMovieIds: new Set(watched),
  }).map(({ id }) => id);
const old = (...ids: number[]) => ids.map((id) => votableMovie(id));

describe('choosing movies for a vote', () => {
  it('offers eight, the longest on the list first', () => {
    expect(choose(old(5, 3, 9, 1, 7, 2, 8, 4, 6, 10))).toEqual([5, 3, 9, 1, 7, 2, 8, 4]);
  });

  it('goes by the moment a movie was added, however it is written', () => {
    const [first, second] = old(1, 2);
    expect(chooseMovies({
      items: [
        { added_at: '2026-01-01T01:00:00+00:00', id: 'a', movie: second },
        { added_at: '2026-01-01T02:00:00+02:00', id: 'b', movie: first },
      ],
      offeredTmdbIds: new Set(),
      watchedMovieIds: new Set(),
    }).map(({ id }) => id)).toEqual([1, 2]);
  });

  it('leaves out movies probably still playing, not out yet, or without a release date', () => {
    expect(choose([
      votableMovie(1, daysAgo(10)), votableMovie(2, '2999-01-01'), votableMovie(3, null),
      votableMovie(4, daysAgo(60)),
    ])).toEqual([4]);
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
    expect(toOfferedMovie(votableMovie(1))).toMatchObject({
      genres: ['Drama'], movie: { id: 1, tmdbId: 601 }, place: null, runtimeMinutes: 91,
    });
    expect(toOfferedMovie({ ...votableMovie(1), raw_json: null }))
      .toMatchObject({ genres: [], runtimeMinutes: null });
  });
});
