import { listFriendsForMoviePage } from '../../../lib/api/friends-web';

/**
 * The friends who want to see this movie too. Nothing for someone in no circle,
 * or when that can't be read. Render it in a Suspense, so the page never waits.
 */
export async function MovieFriends({ session, tmdbId }: {
  session: Parameters<typeof listFriendsForMoviePage>[0];
  tmdbId: number;
}) {
  const friends = await listFriendsForMoviePage(session, tmdbId);

  return friends.length > 0 ? (
    <section className="rounded-xl border border-accent/30 bg-accent-soft p-4 [overflow-wrap:anywhere] sm:px-6">
      <h2 className="text-base font-semibold text-ink">Friends who want to see it</h2>
      <p className="mt-1 text-sm text-ink">{friends.map(({ name }) => name).join(', ')}</p>
    </section>
  ) : null;
}
