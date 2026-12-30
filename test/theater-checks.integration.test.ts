import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSupabaseFriendPlansRepository } from '../src/lib/supabase/friend-plans';
import { createSupabaseFriendsRepository } from '../src/lib/supabase/friends';
import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../src/lib/supabase/watchlist';
import { mapWatchlistMovieRow, mapWatchlistRow } from '../src/lib/watchlist';
import { buildWatchlistRow } from './support';

const row = buildWatchlistRow();

/** A client whose every query on a table gives that table's answer. */
function clientWith(answers: Record<string, { data: unknown; error: unknown }>) {
  const from = vi.fn((table: string) => {
    const query: object = new Proxy({}, {
      get: (_, method) => (method === 'then'
        ? (resolve: (answer: unknown) => void) => resolve(answers[table])
        : () => query),
    });

    return query;
  });

  return { client: { from } as unknown as ServerSupabaseClient, from };
}

const check = {
  data: {
    checked_at: new Date().toISOString(), playing_tmdb_ids: [row.movie!.tmdb_id], unmatched_titles: [],
  },
  error: null,
};
const plan = { id: 'plan', movie: row.movie, people: [], picked_time_id: null, started_by: null, times: [] };

function read(theaterChecks: { data: unknown; error: unknown }) {
  const { client, from } = clientWith({
    friend_plans: { data: [plan], error: null },
    movies: { data: [row.movie], error: null },
    theater_checks: theaterChecks,
    watchlist_items: { data: [row, { ...row, id: 'second' }], error: null },
  });
  const clients = { adminClient: client, userClient: client };

  return {
    from,
    async statuses() {
      const items = await createSupabaseWatchlistRepository(clients).listItemsForWatchlist('list');
      const movies = await createSupabaseFriendsRepository(clients).listMovies([row.movie!.id]);
      const plans = await createSupabaseFriendPlansRepository(clients).listPlans();

      return [
        ...items.map((item) => mapWatchlistRow(item).movie),
        ...movies.map(mapWatchlistMovieRow),
        ...plans.map(({ movie }) => movie),
      ].map(({ theaterStatus }) => theaterStatus);
    },
  };
}

describe('where listed movies stand with theaters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('comes with lists, friends’ movies and plans, from one read per request', async () => {
    const { from, statuses } = read(check);

    expect(await statuses()).toEqual(['playing', 'playing', 'playing', 'playing']);
    expect(from.mock.calls.filter(([table]) => table === 'theater_checks')).toHaveLength(1);
  });

  it('is unknown, and nothing fails, when the check cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await read({ data: null, error: { message: 'no such table' } }).statuses())
      .toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
