import { loadFriendsForMoviePage } from '../../../lib/api/friends-web';
import { areShowtimesConfigured } from '../../../lib/showtimes/sources';
import type { PlannableMovie } from '../../friends/plans/plan-draft';
import { FriendsAndPlan } from '../../friends/plans/start-plan';

/**
 * The friends who want to see this movie too. Nothing for someone in no circle,
 * or when that can't be read. Render it in a Suspense, so the page never waits.
 */
export async function MovieFriends({ movie, session }: {
  movie: PlannableMovie;
  session: Parameters<typeof loadFriendsForMoviePage>[0];
}) {
  const found = await loadFriendsForMoviePage(session, movie.tmdbId);

  return found && (
    <FriendsAndPlan {...found} movie={movie} showtimesEnabled={areShowtimesConfigured()} />
  );
}
