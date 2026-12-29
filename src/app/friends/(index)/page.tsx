import type { Metadata } from 'next';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { listCircles, listCountableLists, listMoviesByCircle } from '../../../lib/friends';
import { listPlans } from '../../../lib/friends/plans';
import { FriendsPageClient } from '../friends-page-client';

export const metadata: Metadata = {
  title: 'Friends',
  description: 'Your friends circles, and the movies you all want to see.',
};

/** Why someone was brought here from a circle's page. */
const NOTICES: Record<string, string> = {
  gone: 'You’re not in that circle.',
  left: 'You left the circle.',
};

export default async function FriendsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireFriendsPageActor('/friends');
  const [circles, plans, { notice }] = await Promise.all([
    listCircles(actor),
    listPlans(actor).catch(() => {
      console.error('[friends] Could not read the plans for the Friends page.');
      return null;
    }),
    searchParams,
  ]);
  // Null when they can't be read, so that the rest of the page still works.
  const [movies, ...lists] = circles.length > 0 ? await Promise.all([
    listMoviesByCircle(actor).catch(() => {
      console.error('[friends] Could not read the movies in common.');
      return null;
    }),
    ...circles.map(({ id }) => listCountableLists({ ...actor, circleId: id }).catch(() => null)),
  ]) : [];

  return (
    <FriendsPageClient
      accountId={actor.userId}
      initialCircles={circles}
      lists={Object.fromEntries(circles.map(({ id }, index) => [id, lists[index]]))}
      movies={movies}
      notice={notice === 'gone' || notice === 'left' ? NOTICES[notice] : null}
      plans={plans}
    />
  );
}
