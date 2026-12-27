import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { FriendsError, accessDenied, planNotFound } from '../friends/errors';
import type { FriendPlansRepository, NewPlanTime, PlanAnswer, StoredPlan } from '../friends/plan-types';
import { WatchlistDataError, mapWatchlistMovieRow, type WatchlistMovieRow } from '../watchlist';
import type { Database } from './database';
import type { ServerSupabaseClient } from './server';
import { createSupabaseWatchlistRepository } from './watchlist';

/** Someone in the plan is leaving at this very moment. Nothing changed. */
const BUSY_CODES = ['55P03', '40P01'];
const RETRY_DELAYS_MS = [100, 400];

/** One request, so that a plan's parts are all from the same moment. */
const PLAN_COLUMNS = `
  id, picked_time_id, started_by,
  movie:movies(id, tmdb_id, title, release_date, raw_json, updated_at),
  people:friend_plan_people(member_id, answer, going, marks:friend_plan_marks(time_id)),
  times:friend_plan_times!friend_plan_times_plan_id_fkey(
    id, theater_name, city, starts_at_local, time_zone, format, source, booking_url, tickets_url
  )
`;

type TimeRow = Database['public']['Tables']['friend_plan_times']['Row'];

interface PlanRow {
  id: string;
  movie: WatchlistMovieRow;
  people: Array<{
    answer: PlanAnswer;
    going: boolean | null;
    marks: Array<{ time_id: string }>;
    member_id: string;
  }>;
  picked_time_id: string | null;
  started_by: string | null;
  times: TimeRow[];
}

function toPlan(row: PlanRow): StoredPlan {
  return {
    id: row.id,
    movie: mapWatchlistMovieRow(row.movie),
    people: row.people.map((person) => ({
      answer: person.answer,
      going: person.going,
      markedTimeIds: person.marks.map((mark) => mark.time_id),
      memberId: person.member_id,
    })),
    pickedTimeId: row.picked_time_id,
    startedBy: row.started_by,
    times: row.times.map((time) => ({
      bookingUrl: time.booking_url,
      city: time.city,
      format: time.format,
      id: time.id,
      source: time.source,
      startsAt: time.starts_at_local.slice(0, 16),
      theaterName: time.theater_name,
      ticketsUrl: time.tickets_url,
      timeZone: time.time_zone,
    })),
  };
}

const toTimeInput = (time: NewPlanTime) => ({
  city: time.city,
  format: time.format,
  starts_at_local: time.startsAt,
  theater_name: time.theaterName,
  time_zone: time.timeZone,
});

/** The refusals in `docs/technical/data-model.md`. Never logged, as in `friends.ts`. */
function toPlanError(error: PostgrestError): Error {
  switch (error.code) {
    case '42501':
      return planNotFound();
    case '22023':
      return new FriendsError('invalid_input', 'That request is not valid.');
    case 'MC003':
      return new FriendsError('too_many_times', 'A plan can have up to 50 times.');
    case '55P03':
    case '40P01':
      return new FriendsError('try_again', 'Someone is leaving this plan right now. Try again.');
    default:
      return new WatchlistDataError('Supabase request failed.');
  }
}

/** Runs a query, and again when it lost to someone leaving. */
async function run<T>(query: () => PromiseLike<PostgrestSingleResponse<T>>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const { data, error } = await query();

    if (!error) {
      return data;
    }

    if (!BUSY_CODES.includes(error.code) || attempt === RETRY_DELAYS_MS.length) {
      throw toPlanError(error);
    }

    await new Promise((resolve) => { setTimeout(resolve, RETRY_DELAYS_MS[attempt]); });
  }
}

export function createSupabaseFriendPlansRepository(clients: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): FriendPlansRepository {
  const { adminClient, userClient } = clients;
  // The person's own client, so row level security decides which plans there are.
  const readPlans = () => userClient.from('friend_plans').select(PLAN_COLUMNS);

  return {
    async findMovieId(tmdbId) {
      const row = await run(() =>
        adminClient.from('movies').select('id').eq('tmdb_id', tmdbId).maybeSingle());

      return row?.id ?? null;
    },

    async getPlan(planId) {
      const row = await run<unknown>(() => readPlans().eq('id', planId).maybeSingle());

      return row ? toPlan(row as PlanRow) : null;
    },

    async listPlans() {
      const rows = await run<unknown>(() => readPlans().order('created_at', { ascending: false }));

      return (rows as PlanRow[]).map(toPlan);
    },

    async saveMovie(detail) {
      return createSupabaseWatchlistRepository(clients).upsertMovie(detail);
    },

    async start({ id, memberIds, movieId, times }) {
      await run(() => userClient.rpc('start_friend_plan', {
        asked_member_ids: memberIds,
        new_plan_id: id,
        new_times: times.map(toTimeInput),
        target_movie_id: movieId,
      })).catch((error: unknown) => {
        // Left the circle meanwhile, or the id belongs to another plan.
        throw error instanceof FriendsError && error.code === 'plan_not_found'
          ? accessDenied() : error;
      });
    },
  };
}
