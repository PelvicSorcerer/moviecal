import type { WatchlistMovieRow } from '../../../src/lib/watchlist';
import { listNotFound } from '../../../src/lib/watchlist-vote/errors';
import type { VoteRepository } from '../../../src/lib/watchlist-vote';

export const LIST = '10000000-0000-4000-8000-00000000000a';

/**
 * One shared list, with its names and pick, in memory, following the rules of the database
 * functions (`docs/technical/data-model.md`).
 */
export function createVotesWorld(movies: WatchlistMovieRow[]) {
  const members: Array<{ id: string; name: string | null; userId: string }> = [];
  const watched = new Map<string, number[]>();
  let pick: { movieId: number; pickedAt: string; pickedBy: string } | null = null;

  function repositoryFor(userId: string): VoteRepository {
    const own = (listId = LIST) => {
      const member = members.find((other) => other.userId === userId);
      if (!member || listId !== LIST) throw listNotFound();
      return member;
    };

    return {
      async listItems() {
        return movies.map((movie) => ({
          added_at: `2026-01-${String(movie.id).padStart(2, '0')}T00:00:00Z`,
          id: `item-${movie.id}`,
          movie,
        }));
      },
      async listMovies(movieIds) { return movies.filter(({ id }) => movieIds.includes(id)); },
      async listPeople(listId) {
        own(listId);
        return members.map((member) => ({
          id: member.id, isYou: member.userId === userId, name: member.name,
        }));
      },
      async listWatchedMovieIds(_listId, memberIds, movieIds) {
        return new Set(members.filter(({ id }) => memberIds.includes(id))
          .flatMap((member) => watched.get(member.userId) ?? [])
          .filter((id) => movieIds.includes(id)));
      },
      async readPick(listId) { own(listId); return pick; },
      async setName(listId, name) { own(listId).name = name; },
      async setPick(listId, movieId) {
        pick = { movieId, pickedAt: '2026-12-29T02:00:00+00:00', pickedBy: own(listId).id };
      },
    };
  }

  return {
    idOf: (userId: string) => members.find((member) => member.userId === userId)!.id,
    join(userId: string, name: string | null) {
      members.push({ id: `30000000-0000-4000-8000-00000000000${members.length + 1}`, name, userId });
    },
    repositoryFor,
    watch(userId: string, ...movieIds: number[]) { watched.set(userId, movieIds); },
  };
}

export const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Out since 2020, unless told otherwise. */
export function votableMovie(id: number, releaseDate: string | null = '2020-05-14'): WatchlistMovieRow {
  return {
    id,
    raw_json: { genres: [{ name: 'Drama' }], poster_path: `/${id}.jpg`, runtime: 90 + id },
    release_date: releaseDate,
    title: `Movie ${id}`,
    tmdb_id: 600 + id,
    updated_at: '2026-12-28T00:00:00Z',
  };
}
