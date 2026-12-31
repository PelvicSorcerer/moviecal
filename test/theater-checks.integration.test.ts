import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSupabaseFriendPlansRepository } from '../src/lib/supabase/friend-plans';
import { createSupabaseFriendsRepository } from '../src/lib/supabase/friends';
import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../src/lib/supabase/watchlist';
import { createSupabaseVoteRepository } from '../src/lib/supabase/watchlist-vote';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';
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

describe('whether listed movies play near the home of the person asking', () => {
  afterEach(() => vi.restoreAllMocks());

  const checkedAt = new Date().toISOString();
  const place = findZipCoordinates('72712')!;
  const tables = {
    area_checks: {
      data: [{
        area: '727',
        checked_at: checkedAt,
        showings_on: checkedAt.slice(0, 10),
        theaters: [{ ...place, tmdb_ids: [row.movie!.tmdb_id], unmatched_titles: [] }],
      }],
      error: null,
    },
    movies: { data: [row.movie], error: null },
    region_theaters: {
      data: ['64', '65', '72', '74'].map((region) => ({
        read_at: checkedAt, region, theaters: [{ ...place, zip: '72712' }],
      })),
      error: null,
    },
    theater_checks: check,
    watchlist_items: { data: [row], error: null },
  };

  async function answersFor(homeZips: { data: unknown; error: unknown }, isServer = false) {
    const admin = clientWith({ ...tables, home_zips: { data: { zip: '72712' }, error: null } });
    const person = clientWith({ friend_plans: { data: [plan], error: null }, home_zips: homeZips });
    const clients = { adminClient: admin.client, userClient: isServer ? admin.client : person.client };
    const items = await createSupabaseWatchlistRepository(clients).listItemsForWatchlist('list');
    const movies = await createSupabaseFriendsRepository(clients).listMovies([row.movie!.id]);
    const votes = await createSupabaseVoteRepository({ ...clients, userId: 'account' }).listMovies([row.movie!.id]);
    const plans = isServer ? [] : await createSupabaseFriendPlansRepository(clients).listPlans();

    return {
      admin,
      answers: [
        ...items.map((item) => mapWatchlistRow(item).movie),
        ...[...movies, ...votes].map(mapWatchlistMovieRow),
        ...plans.map(({ movie }) => movie),
      ].map(({ nearHome }) => nearHome),
      person,
    };
  }

  const readsOf = ({ from }: ReturnType<typeof clientWith>, table: string) =>
    from.mock.calls.filter(([name]) => name === table).length;

  it('comes with lists, friends’ movies, votes and plans, from one read with their own client', async () => {
    const { admin, answers, person } = await answersFor({ data: { zip: '72712' }, error: null });

    expect(answers).toEqual(Array(4).fill({ checkedOn: checkedAt.slice(0, 10), status: 'yes' }));
    expect(readsOf(person, 'home_zips')).toBe(1);
    expect(readsOf(admin, 'home_zips')).toBe(0);
    expect(readsOf(admin, 'area_checks')).toBe(1);
    expect(JSON.stringify(answers)).not.toMatch(/727/);
  });

  it('is not known without a home ZIP code, and nothing about areas is read', async () => {
    const { admin, answers } = await answersFor({ data: null, error: null });

    expect(answers).toEqual(Array(4).fill({ checkedOn: null, status: 'unknown' }));
    expect(readsOf(admin, 'area_checks')).toBe(0);
  });

  it('is not known, and nothing fails or logs a ZIP code, when it cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { answers } = await answersFor({ data: null, error: { code: 'XX000', message: 'row (72712)' } });

    expect(answers).toEqual(Array(4).fill({ checkedOn: null, status: 'unknown' }));
    expect(JSON.stringify(log.mock.calls)).not.toContain('72712');
  });

  it('reads nobody’s home ZIP code for the calendar feed and the nightly refresh', async () => {
    const { admin, answers } = await answersFor({ data: null, error: null }, true);

    expect(answers).toEqual(Array(3).fill({ checkedOn: null, status: 'unknown' }));
    expect(readsOf(admin, 'home_zips')).toBe(0);
  });
});
