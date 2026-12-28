import type { Metadata } from 'next';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { getCircle } from '../../../lib/friends';
import { listPlans } from '../../../lib/friends/plans';
import { FriendsPageClient } from '../friends-page-client';

export const metadata: Metadata = {
  title: 'Friends',
  description: 'Your friends circle, for finding movies you all want to see.',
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
  const [circle, plans, { notice }] = await Promise.all([
    getCircle(actor),
    listPlans(actor).catch(() => {
      console.error('[friends] Could not read the plans for the Friends page.');
      return null;
    }),
    searchParams,
  ]);

  return (
    <FriendsPageClient
      accountId={actor.userId}
      initialCircle={circle}
      notice={notice === 'gone' || notice === 'left' ? NOTICES[notice] : null}
      plans={plans}
    />
  );
}
