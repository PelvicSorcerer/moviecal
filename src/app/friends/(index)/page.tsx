import type { Metadata } from 'next';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { getCircle, listCountableLists, listSharedMovies } from '../../../lib/friends';
import { FriendsPageClient } from '../friends-page-client';

export const metadata: Metadata = {
  title: 'Friends',
  description: 'Your friends circle, and the movies you all want to see.',
};

/** Why someone was brought here from the circle's page. */
const NOTICES: Record<string, string> = {
  gone: 'You’re no longer in this circle.',
  left: 'You left the circle.',
};

export default async function FriendsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireFriendsPageActor('/friends');
  const [circle, { notice }] = await Promise.all([getCircle(actor), searchParams]);
  // Null when they can't be read, so that the rest of the page still works.
  const [movies, lists] = circle ? await Promise.all([
    listSharedMovies(actor.repository).catch(() => {
      console.error('[friends] Could not read the movies in common.');

      return null;
    }),
    listCountableLists(actor).catch(() => null),
  ]) : [];

  return (
    <FriendsPageClient
      accountId={actor.userId}
      initialCircle={circle}
      lists={lists}
      movies={movies}
      notice={notice === 'gone' || notice === 'left' ? NOTICES[notice] : null}
    />
  );
}
