import type { CalendarShowing } from '../calendar-feed';
import { readRuntimeMinutes } from '../tmdb/client';
import { WatchlistDataError } from '../watchlist';
import type { Json } from './database';
import type { ServerSupabaseClient } from './server';

interface ShowingRow {
  created_at: string;
  id: string;
  movie: { raw_json: Json; title: string };
  picked: {
    booking_url: string | null;
    city: string | null;
    format: string | null;
    source: string | null;
    starts_at_local: string;
    theater_name: string;
    tickets_url: string | null;
    time_zone: string;
  };
}

/**
 * The picked times one person is going to. The feed has no signed-in user, so this
 * takes the service role, and the two filters on `people` are all that keeps one
 * person's plans out of another's calendar. No name is read.
 */
export async function listCalendarShowings(args: {
  adminClient: ServerSupabaseClient;
  userId: string;
}): Promise<CalendarShowing[]> {
  const { data, error } = await args.adminClient
    .from('friend_plans')
    .select(`
      id, created_at,
      movie:movies!inner(title, raw_json),
      picked:friend_plan_times!friend_plans_picked_time_fkey!inner(
        theater_name, city, starts_at_local, time_zone, format, source, booking_url, tickets_url
      ),
      people:friend_plan_people!inner(going, member:friend_circle_members!inner(user_id))
    `)
    .eq('people.going', true)
    .eq('people.member.user_id', args.userId);

  if (error) {
    throw new WatchlistDataError('Supabase request failed.');
  }

  return (data as unknown as ShowingRow[]).map(({ created_at, id, movie, picked }) => ({
    city: picked.city,
    format: picked.format,
    link: picked.booking_url ?? picked.tickets_url,
    planCreatedAt: created_at,
    planId: id,
    runtimeMinutes: readRuntimeMinutes(movie.raw_json),
    source: picked.source,
    startsAt: picked.starts_at_local.slice(0, 16),
    theaterName: picked.theater_name,
    timeZone: picked.time_zone,
    title: movie.title,
  }));
}
